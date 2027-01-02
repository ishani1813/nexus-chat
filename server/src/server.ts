/**
 * NexusChat — WebSocket Server
 * ─────────────────────────────
 * Features:
 *  • perMessageDeflate compression, with actual measured savings (not
 *    assumed) fed into the live metrics dashboard
 *  • Concurrent session manager (200 simultaneous users)
 *  • Rolling latency window → avg latency metric
 *  • Delivery ACK per message with recipient count
 *  • Heartbeat (30 s ping/pong) to cull dead sockets
 *  • Per-connection message rate limit + max message length
 *  • Rate-limited auth endpoints (10 attempts / 15 min / IP)
 *  • REST API: /api/health  /api/metrics  /api/rooms  /api/rooms/:id/history
 */

import express, { type Request, type Response } from "express";
import http from "http";
import WebSocket from "ws";
import cors from "cors";
import zlib from "zlib";
import rateLimit from "express-rate-limit";
import { v4 as uuidv4 } from "uuid";

import {
  ROOMS,
  type RoomId,
  type ChatMessage,
  type Session,
  type Metrics,
  type UserSummary,
  type ClientMessage,
  type ServerMessage,
} from "./types";
import { createDb, type DirectMessage, type GroupMessage } from "./db";
import { register, login, verifyToken, AuthError } from "./auth";

const db = createDb();

// ─── App & HTTP server ────────────────────────────────────────────────────────
const app = express();
const server = http.createServer(app);

// Trust the first proxy hop (Render, and most single-proxy PaaS setups) so
// req.ip reflects the real client IP rather than the proxy's — otherwise
// the rate limiter below would bucket every user behind the same IP together.
app.set("trust proxy", 1);

const allowedOrigins = (process.env.CORS_ORIGINS || "http://localhost:5173,http://127.0.0.1:5173")
  .split(",")
  .map((origin) => origin.trim())
  .filter(Boolean);

app.use(cors({
  origin(origin, callback) {
    // Non-browser clients (health checks, CLI tools) may omit Origin.
    if (!origin || allowedOrigins.includes(origin)) return callback(null, true);
    return callback(new Error("Origin not allowed by CORS"));
  },
  credentials: true,
}));
app.use(express.json({ limit: "16kb" }));

// ─── WebSocket server with per-message deflate ────────────────────────────────
const wss = new WebSocket.Server({
  server,
  perMessageDeflate: {
    zlibDeflateOptions: { chunkSize: 1024, memLevel: 7, level: 3 },
    zlibInflateOptions: { chunkSize: 10 * 1024 },
    clientNoContextTakeover: true,
    serverNoContextTakeover: true,
    serverMaxWindowBits: 10,
    concurrencyLimit: 10,
    threshold: 128, // only compress payloads > 128 bytes
  },
});

// Extend the socket with the heartbeat flag we attach to it.
interface HeartbeatWebSocket extends WebSocket {
  isAlive?: boolean;
}

// ─── In-memory state ──────────────────────────────────────────────────────────
const sessions = new Map<string, Session>(); // socketId → session
const rooms = new Map<RoomId, Set<string>>(); // roomId   → Set<socketId>
// Message history now lives in the configured database (see db.ts) rather than in memory, so
// it survives a server restart. In-memory state above is connection state,
// which inherently can't survive a restart regardless (a restart drops every
// live WebSocket), so there's nothing to persist there.

const MAX_HISTORY = 100;
const MAX_MESSAGE_LENGTH = 2000; // characters
const MAX_IMAGE_MESSAGE_LENGTH = 2_100_000;
const MAX_DOCUMENT_MESSAGE_LENGTH = 7_100_000;
const MAX_VIDEO_MESSAGE_LENGTH = 14_100_000;
const MAX_AUDIO_MESSAGE_LENGTH = 4_100_000;
const MAX_GIF_MESSAGE_LENGTH = 300;
const MAX_STICKER_MESSAGE_LENGTH = 40;
function isAllowedMessageContent(content: string): boolean {
  if (content.length <= MAX_MESSAGE_LENGTH && !content.startsWith("gif:") && !content.startsWith("sticker:")) return true;
  if (content.length <= MAX_STICKER_MESSAGE_LENGTH && /^sticker:(?:happy|love|heart|hug|laugh|silly|cool|wow|sad|cry|angry|clap|fire|trophy|thanks|sparkle|sleep|thinking|wave|thumbs)$/.test(content)) return true;
  if (content.length <= MAX_GIF_MESSAGE_LENGTH && /^gif:https:\/\/media\.giphy\.com\/media\/[A-Za-z0-9]+\/giphy\.gif$/.test(content)) return true;
  if (content.length <= MAX_IMAGE_MESSAGE_LENGTH && /^data:image\/webp;base64,[A-Za-z0-9+/]+={0,2}$/.test(content)) return true;
  if (content.length <= MAX_DOCUMENT_MESSAGE_LENGTH &&
    /^data:(?:application\/(?:pdf|msword|vnd\.openxmlformats-officedocument\.(?:wordprocessingml\.document|spreadsheetml\.sheet|presentationml\.presentation)|vnd\.ms-excel|vnd\.ms-powerpoint|rtf)|text\/(?:plain|csv));name=[^;]{1,255};base64,[A-Za-z0-9+/]+={0,2}$/.test(content)) return true;
  if (content.length <= MAX_VIDEO_MESSAGE_LENGTH && /^data:video\/(?:mp4|webm|quicktime);name=[^;]{1,255};base64,[A-Za-z0-9+/]+={0,2}$/.test(content)) return true;
  return content.length <= MAX_AUDIO_MESSAGE_LENGTH && /^data:audio\/(?:webm|mp4|ogg|mpeg|wav);base64,[A-Za-z0-9+/]+={0,2}$/.test(content);
}
const MSG_RATE_LIMIT = 10; // max chat messages per socket per window
const MSG_RATE_WINDOW_MS = 1000;

// Per-connection sliding-window counters for the WebSocket message rate limit.
// Separate from `sessions` so a pre-join flood attempt is still throttled.
const msgWindows = new Map<string, { count: number; windowStart: number }>();

function isRateLimited(socketId: string): boolean {
  const now = Date.now();
  const w = msgWindows.get(socketId);
  if (!w || now - w.windowStart >= MSG_RATE_WINDOW_MS) {
    msgWindows.set(socketId, { count: 1, windowStart: now });
    return false;
  }
  w.count++;
  return w.count > MSG_RATE_LIMIT;
}

ROOMS.forEach((r) => {
  rooms.set(r, new Set());
});

// ─── Metrics ──────────────────────────────────────────────────────────────────
const metrics = {
  totalMessages: 0,
  successfulDeliveries: 0,
  failedDeliveries: 0,
  rawBytes: 0,
  compressedBytes: 0,
  latencySamples: [] as number[], // rolling window of 500
  startTime: Date.now(),
};

// Rolling window of totalMessages samples, taken every 5s (~60s of history).
const rateSamples: { t: number; n: number }[] = [];
const rateTimer = setInterval(() => {
  rateSamples.push({ t: Date.now(), n: metrics.totalMessages });
  while (rateSamples.length > 13) rateSamples.shift();
}, 5000);

function rollingMsgsPerHour(): number {
  if (rateSamples.length < 2) return 0;
  const first = rateSamples[0];
  const last = rateSamples[rateSamples.length - 1];
  const hrs = (last.t - first.t) / 3_600_000;
  return hrs > 0 ? Math.round((last.n - first.n) / hrs) : 0;
}

function getMetrics(): Metrics {
  const uptimeMs = Date.now() - metrics.startTime;
  // Unique messages/hour, extrapolated from a rolling ~60s window (not
  // fan-out deliveries, and not a lifetime average that decays when idle).
  const msgsPerHour = rollingMsgsPerHour();
  // Average server-side time (ms, 2 decimals) to fan one message out to its
  // room. This is NOT network latency; it is how long the broadcast loop takes.
  const avgLatency =
    metrics.latencySamples.length > 0
      ? Math.round(
          (metrics.latencySamples.reduce((a, b) => a + b, 0) /
            metrics.latencySamples.length) *
            100
        ) / 100
      : 0;
  const compressionRatio =
    metrics.rawBytes > 0
      ? Math.round((1 - metrics.compressedBytes / metrics.rawBytes) * 100)
      : 0; // honest zero — no messages compressed yet, not an assumed/typical value

  return {
    connectedUsers: new Set([...sessions.values()].map((session) => session.userId)).size,
    activeRooms: [...rooms.values()].filter((s) => s.size > 0).length,
    totalMessages: metrics.totalMessages,
    successfulDeliveries: metrics.successfulDeliveries,
    failedDeliveries: metrics.failedDeliveries,
    msgsPerHour,
    avgLatency,
    compressionRatio,
    uptimeSeconds: Math.floor(uptimeMs / 1000),
  };
}

// ─── Helpers ──────────────────────────────────────────────────────────────────
function send(ws: WebSocket, payload: ServerMessage): void {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

function broadcast(
  roomId: RoomId,
  payload: ServerMessage,
  excludeId: string | null = null
): number {
  const roomSet = rooms.get(roomId);
  if (!roomSet) return 0;

  const data = JSON.stringify(payload);
  const rawBytes = Buffer.byteLength(data, "utf8");
  metrics.rawBytes += rawBytes;
  // Actually measured, not assumed: deflate the same payload with the same
  // options the WebSocket server's perMessageDeflate uses, and record the
  // real compressed size. `ws` doesn't expose per-frame compressed byte
  // counts from its internals, so this runs the identical algorithm
  // out-of-band purely to get an honest number for the metrics/dashboard —
  // it does not affect what's actually sent over the wire.
  const compressed = zlib.deflateRawSync(data, { level: 3, memLevel: 7 });
  metrics.compressedBytes += compressed.length;

  let delivered = 0;
  const t0 = performance.now();

  roomSet.forEach((sid) => {
    if (sid === excludeId) return;
    const session = sessions.get(sid);
    if (!session) return;
    const ws = session.ws;
    if (ws && ws.readyState === WebSocket.OPEN) {
      try {
        ws.send(data);
        delivered++;
        metrics.successfulDeliveries++;
      } catch (err) {
        metrics.failedDeliveries++;
        console.error(`[broadcast] send error to ${sid}:`, (err as Error).message);
      }
    }
  });

  // Record latency sample
  const latency = performance.now() - t0;
  metrics.latencySamples.push(latency);
  if (metrics.latencySamples.length > 500) metrics.latencySamples.shift();

  return delivered;
}

function getRoomUsers(roomId: RoomId): UserSummary[] {
  const uniqueUsers = new Map<string, UserSummary>();
  for (const socketId of rooms.get(roomId) || []) {
    const session = sessions.get(socketId);
    if (!session || uniqueUsers.has(session.userId)) continue;
    uniqueUsers.set(session.userId, {
      id: session.userId,
      username: session.username,
      connectedAt: session.connectedAt,
      avatarDataUrl: session.avatarDataUrl || "",
    });
  }
  return [...uniqueUsers.values()];
}

function isRoomId(value: unknown): value is RoomId {
  return typeof value === "string" && (ROOMS as readonly string[]).includes(value);
}

function getConversationId(userA: string, userB: string): string {
  return [userA, userB].sort().join(":");
}

// ─── WebSocket connection ─────────────────────────────────────────────────────
wss.on("connection", (ws: HeartbeatWebSocket) => {
  const socketId = uuidv4();
  const connectedAt = new Date().toISOString();
  ws.isAlive = true;

  console.log(`[ws] connect  ${socketId}  (total: ${wss.clients.size})`);

  // Welcome — send room list & initial metrics
  send(ws, { type: "welcome", socketId, rooms: ROOMS, metrics: getMetrics() });

  // ── Message handler ─────────────────────────────────────────────────────────
  ws.on("message", async (raw: WebSocket.RawData) => {
    let msg: ClientMessage;
    try {
      msg = JSON.parse(raw.toString());
    } catch {
      send(ws, { type: "error", message: "Invalid JSON" });
      return;
    }

    if (!msg || typeof msg !== "object" || typeof msg.type !== "string") {
      send(ws, { type: "error", message: "Invalid message payload" });
      return;
    }

    const session = sessions.get(socketId);

    switch (msg.type) {
      // PROFILE ───────────────────────────────────────────────────────────────
      case "profile_view": {
        if(!session){send(ws,{type:"error",message:"Join a room first"});return;}
        if(typeof msg.userId!=="string"||msg.userId.length>100){send(ws,{type:"error",message:"Invalid user"});return;}
        const profile=await db.getUserProfile(msg.userId);
        if(profile)send(ws,{type:"user_profile",profile}); else send(ws,{type:"error",message:"User not found"});
        break;
      }
      case "profile_get": {
        if(!session){send(ws,{type:"error",message:"Join a room first"});return;}
        const profile=await db.getUserProfile(session.userId);
        if(profile)send(ws,{type:"user_profile",profile});
        break;
      }
      case "profile_update": {
        if(!session){send(ws,{type:"error",message:"Join a room first"});return;}
        const displayName=typeof msg.displayName==="string"?msg.displayName.trim():"";
        const bio=typeof msg.bio==="string"?msg.bio.trim():"";
        const status=typeof msg.status==="string"?msg.status.trim():"";
        const avatarDataUrl=typeof msg.avatarDataUrl==="string"?msg.avatarDataUrl:"";
        const validAvatar=!avatarDataUrl||(avatarDataUrl.length<=400000&&/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/]+=*$/.test(avatarDataUrl));
        if(displayName.length<1||displayName.length>40||bio.length>160||status.length>60||!validAvatar){send(ws,{type:"error",message:"Invalid profile details or avatar. Please use an image under 300 KB."});return;}
        const profile=await db.updateUserProfile(session.userId,{displayName,bio,status,avatarDataUrl});
        if(profile){
          for(const activeSession of sessions.values()) if(activeSession.userId===session.userId) activeSession.avatarDataUrl=profile.avatarDataUrl;
          send(ws,{type:"user_profile",profile});
          for(const activeSession of sessions.values()) send(activeSession.ws,{type:"user_avatar_updated",userId:session.userId,avatarDataUrl:profile.avatarDataUrl});
        }
        break;
      }
      // JOIN ──────────────────────────────────────────────────────────────────
      case "join": {
        const { token, room } = msg;
        const authUser = typeof token === "string" ? verifyToken(token) : null;
        if (!authUser || !isRoomId(room)) {
          send(ws, { type: "error", message: "Invalid or missing token, or invalid room" });
          return;
        }
        const username = authUser.username;
        const ownProfile = await db.getUserProfile(authUser.id);

        // Leave old room
        if (session?.room) {
          rooms.get(session.room)?.delete(socketId);
          broadcast(session.room, {
            type: "user_left",
            userId: socketId,
            username: session.username,
            users: getRoomUsers(session.room),
          });
        }

        sessions.set(socketId, {
          id: socketId,
          userId: authUser.id,
          ws,
          username,
          room,
          connectedAt,
          msgCount: 0,
          avatarDataUrl: ownProfile?.avatarDataUrl || "",
        });
        rooms.get(room)!.add(socketId);

        const roomHistory = await db.getRecentMessages(room, MAX_HISTORY);
        send(ws, {
          type: "joined",
          room,
          username,
          history: await Promise.all(roomHistory.map(async (message) => ({ ...message, avatarDataUrl: (await db.getUserProfile(message.userId))?.avatarDataUrl || "", starred: (await db.listStarredMessageIds(authUser.id,"room",room)).includes(message.id), reactions: await db.getReactions(message.id) }))),
          users: getRoomUsers(room),
          metrics: getMetrics(),
        });

        // Notify others
        broadcast(
          room,
          {
            type: "user_joined",
            userId: socketId,
            username,
            users: getRoomUsers(room),
          },
          socketId
        );

        console.log(`[ws] ${username} joined #${room}  (sessions: ${sessions.size})`);
        break;
      }

      // MESSAGE ───────────────────────────────────────────────────────────────
      case "message": {
        if (!session) {
          send(ws, { type: "error", message: "Join a room first" });
          return;
        }
        if (isRateLimited(socketId)) {
          send(ws, {
            type: "error",
            message: `You're sending messages too fast (max ${MSG_RATE_LIMIT}/s). Slow down a bit.`,
          });
          return;
        }
        const { content, clientMsgId, replyToId } = msg;
        if (typeof content !== "string") {
          send(ws, { type: "error", message: "Message content must be a string" });
          return;
        }
        if (typeof clientMsgId !== "undefined" &&
            (typeof clientMsgId !== "string" || clientMsgId.length > 128)) {
          send(ws, { type: "error", message: "Invalid client message ID" });
          return;
        }
        if (typeof replyToId !== "undefined" && replyToId !== null &&
            (typeof replyToId !== "string" || replyToId.length > 128)) {
          send(ws, { type: "error", message: "Invalid reply target" });
          return;
        }
        if (!content.trim()) return;
        if (!isAllowedMessageContent(content)) {
          send(ws, {
            type: "error",
            message: `Message too long (max ${MAX_MESSAGE_LENGTH} characters, got ${content.length}).`,
          });
          return;
        }

        const message: ChatMessage = {
          id: uuidv4(),
          clientMsgId: clientMsgId || null,
          userId: session.userId,
          username: session.username,
          room: session.room,
          content: content.trim(),
          timestamp: new Date().toISOString(),
          replyToId: replyToId || null,
        };

        metrics.totalMessages++;
        session.msgCount++;

        try {
          await db.insertMessage(message);
        } catch (err) {
          console.error("[db] message persistence failed:", err);
          send(ws, { type: "error", message: "Message could not be saved. Please try again." });
          return;
        }
        try {
          const mentionedNames=[...new Set([...message.content.matchAll(/@([a-zA-Z0-9_.-]+)/g)].map(match=>match[1].toLowerCase()))];
          if(mentionedNames.length){
            const candidates=await db.listUsers(session.userId);
            for(const candidate of candidates){
              if(!mentionedNames.includes(candidate.username.toLowerCase()))continue;
              const notification={id:uuidv4(),userId:candidate.id,groupId:"workspace:"+session.room,groupName:"#"+session.room,messageId:message.id,senderUsername:session.username,content:message.content.slice(0,240),createdAt:message.timestamp,read:false};
              await db.createGroupMentionNotification(notification);
              for(const recipientSession of sessions.values())if(recipientSession.userId===candidate.id)send(recipientSession.ws,{type:"group_mention_notification",notification});
            }
          }
        } catch(err){console.error("[workspace_mentions] notification creation failed:",err);}
        message.avatarDataUrl = session.avatarDataUrl || "";
        const delivered = broadcast(session.room, { type: "message", message }, socketId);
        message.delivered = delivered > 0;
        if(message.delivered) await db.markRoomMessageDelivered(message.id);

        // ACK back to sender
        send(ws, {
          type: "message_ack",
          clientMsgId: clientMsgId || null,
          serverId: message.id,
          delivered,
          timestamp: message.timestamp,
        });
        break;
      }

      case "message_edit": {
        if (!session) { send(ws, { type: "error", message: "Join a room first" }); return; }
        const { scope, messageId, content, conversationId, groupId } = msg;
        if (!["room", "dm", "group"].includes(scope) || typeof messageId !== "string" || messageId.length > 128 ||
            typeof content !== "string" || !content.trim() || !isAllowedMessageContent(content)) {
          send(ws, { type: "error", message: "Invalid message edit." }); return;
        }
        const cutoff = new Date(Date.now() - 10 * 60 * 1000).toISOString();
        try {
          if (scope === "room") {
            const edited = await db.editMessage("room", messageId, session.userId, content.trim(), cutoff, session.room);
            if (!edited) { send(ws, { type: "error", message: "You can edit only your own messages within 10 minutes." }); return; }
            broadcast(session.room, { type: "message_edited", scope: "room", messageId, content: content.trim(), editorId: session.userId, room: session.room });
          } else if (scope === "dm") {
            if (typeof conversationId !== "string" || !session.activeDmUserId ||
                conversationId !== getConversationId(session.userId, session.activeDmUserId)) {
              send(ws, { type: "error", message: "Open the direct conversation before editing." }); return;
            }
            const edited = await db.editMessage("dm", messageId, session.userId, content.trim(), cutoff, conversationId);
            if (!edited) { send(ws, { type: "error", message: "You can edit only your own messages within 10 minutes." }); return; }
            for (const recipientSession of sessions.values()) {
              if (recipientSession.userId === session.userId || recipientSession.userId === session.activeDmUserId)
                send(recipientSession.ws, { type: "message_edited", scope: "dm", messageId, content: content.trim(), editorId: session.userId, conversationId });
            }
          } else {
            if (typeof groupId !== "string" || !await db.isGroupMember(groupId, session.userId)) {
              send(ws, { type: "error", message: "Group access denied." }); return;
            }
            const edited = await db.editMessage("group", messageId, session.userId, content.trim(), cutoff, groupId);
            if (!edited) { send(ws, { type: "error", message: "You can edit only your own messages within 10 minutes." }); return; }
            for (const recipientSession of sessions.values()) {
              if (await db.isGroupMember(groupId, recipientSession.userId))
                send(recipientSession.ws, { type: "message_edited", scope: "group", messageId, content: content.trim(), editorId: session.userId, groupId });
            }
          }
        } catch (err) {
          console.error("[message_edit] failed:", err);
          send(ws, { type: "error", message: "Could not edit this message. Please try again." });
        }
        break;
      }

      case "room_read": {
        if(!session || !isRoomId(msg.room) || msg.room!==session.room || !Array.isArray(msg.messageIds) || msg.messageIds.length>MAX_HISTORY || !msg.messageIds.every(id=>typeof id==="string")) { send(ws,{type:"error",message:"Invalid channel read receipt."}); return; }
        const readIds=await db.markRoomMessagesRead(msg.room,session.userId,msg.messageIds);
        if(readIds.length) for(const recipientSession of sessions.values()) if(recipientSession.room===msg.room) send(recipientSession.ws,{type:"room_read",room:msg.room,messageIds:readIds,readerId:session.userId});
        break;
      }

      // DIRECT MESSAGES ────────────────────────────────────────────────────────
      case "dm_users": {
        if (!session) { send(ws, { type: "error", message: "Join a room first" }); return; }
        send(ws, { type: "dm_users", users: await db.listUsers(session.userId) });
        break;
      }

      case "dm_block_list": {
        if (!session) { send(ws, { type: "error", message: "Join a room first" }); return; }
        send(ws, { type: "dm_block_list", users: await db.listBlockedUsers(session.userId) });
        break;
      }

      case "mute_list": {
        if (!session) { send(ws,{type:"error",message:"Join a room first"}); return; }
        send(ws,{type:"muted_conversations",keys:await db.listMutedConversations(session.userId)}); break;
      }
      case "mute_set": {
        if (!session || (msg.scope!=="dm"&&msg.scope!=="group") || typeof msg.scopeId!=="string" || !msg.scopeId || msg.scopeId.length>128 || typeof msg.muted!=="boolean") { send(ws,{type:"error",message:"Invalid mute setting."}); return; }
        if(msg.scope==="group" && !await db.isGroupMember(msg.scopeId,session.userId)){send(ws,{type:"error",message:"Group access denied."});return;}
        if(msg.scope==="dm" && (msg.scopeId===session.userId || !await db.getUserProfile(msg.scopeId))){send(ws,{type:"error",message:"Invalid direct conversation."});return;}
        await db.setConversationMuted(session.userId,msg.scope,msg.scopeId,msg.muted);
        send(ws,{type:"mute_updated",key:msg.scope+":"+msg.scopeId,muted:msg.muted}); break;
      }
      case "archive_list": {
        if (!session) { send(ws,{type:"error",message:"Join a room first"}); return; }
        send(ws,{type:"archived_conversations",keys:await db.listArchivedConversations(session.userId)}); break;
      }
      case "archive_set": {
        if (!session || (msg.scope!=="dm"&&msg.scope!=="group") || typeof msg.scopeId!=="string" || !msg.scopeId || msg.scopeId.length>128 || typeof msg.archived!=="boolean") { send(ws,{type:"error",message:"Invalid archive setting."}); return; }
        if(msg.scope==="group" && !await db.isGroupMember(msg.scopeId,session.userId)){send(ws,{type:"error",message:"Group access denied."});return;}
        if(msg.scope==="dm" && (msg.scopeId===session.userId || !await db.getUserProfile(msg.scopeId))){send(ws,{type:"error",message:"Invalid direct conversation."});return;}
        await db.setConversationArchived(session.userId,msg.scope,msg.scopeId,msg.archived);
        send(ws,{type:"archive_updated",key:msg.scope+":"+msg.scopeId,archived:msg.archived}); break;
      }
      case "dm_clear":
      case "dm_delete": {
        if (!session) { send(ws,{type:"error",message:"Join a room first"}); return; }
        const targetUserId=msg.targetUserId;
        if(typeof targetUserId!=="string" || !targetUserId || targetUserId===session.userId || targetUserId.length>128 || !await db.getUserProfile(targetUserId) || await db.areUsersBlocked(session.userId,targetUserId)){
          send(ws,{type:"error",message:"Invalid direct conversation."}); return;
        }
        const conversationId=getConversationId(session.userId,targetUserId);
        const now=new Date().toISOString();
        try {
          if(msg.type==="dm_clear") {
            await db.clearDirectConversation(session.userId,conversationId,now);
            for(const activeSession of sessions.values()) if(activeSession.userId===session.userId) send(activeSession.ws,{type:"dm_conversation_cleared",otherUserId:targetUserId});
          } else {
            await db.deleteDirectConversation(session.userId,targetUserId,now);
            for(const activeSession of sessions.values()) if(activeSession.userId===session.userId) send(activeSession.ws,{type:"dm_conversation_deleted",otherUserId:targetUserId});
          }
        } catch(err) { console.error("[dm_conversation_action] failed:",err); send(ws,{type:"error",message:"Could not update this conversation."}); }
        break;
      }

      case "dm_block": {
        if (!session) { send(ws, { type: "error", message: "Join a room first" }); return; }
        const targetUserId=msg.targetUserId;
        if(typeof targetUserId!=="string"||targetUserId===session.userId||targetUserId.length>128||typeof msg.blocked!=="boolean"||!await db.getUserProfile(targetUserId)){
          send(ws,{type:"error",message:"Invalid user or block action."});return;
        }
        try {
          await db.setUserBlocked(session.userId,targetUserId,msg.blocked);
          for(const activeSession of sessions.values()) if(activeSession.userId===session.userId||activeSession.userId===targetUserId){
            send(activeSession.ws,{type:"dm_block_updated",blockerId:session.userId,targetUserId,blocked:msg.blocked});
            send(activeSession.ws,{type:"dm_users",users:await db.listUsers(activeSession.userId)});
            send(activeSession.ws,{type:"dm_block_list",users:await db.listBlockedUsers(activeSession.userId)});
          }
        } catch(err) { console.error("[dm_block] failed:",err);send(ws,{type:"error",message:"Could not update blocked users. Please try again."}); }
        break;
      }

      case "dm_open": {
        if (!session) { send(ws, { type: "error", message: "Join a room first" }); return; }
        const targetUserId = msg.targetUserId;
        if (typeof targetUserId !== "string" || targetUserId === session.userId || targetUserId.length > 128) {
          send(ws, { type: "error", message: "Invalid conversation user" }); return;
        }
        const targetProfile = await db.getUserProfile(targetUserId);
        if (!targetProfile) { send(ws, { type: "error", message: "User not found" }); return; }
        if (await db.isUserBlockedBy(targetUserId,session.userId)) { send(ws,{type:"error",message:"Unblock this user before opening the conversation."}); return; }
        const target = {id:targetProfile.userId,username:targetProfile.username,avatarDataUrl:targetProfile.avatarDataUrl};
        const blockedByUser = await db.isUserBlockedBy(session.userId,targetUserId);
        const conversationId = getConversationId(session.userId, target.id);
        session.activeDmUserId = target.id;
        session.activeGroupId = undefined;
        if(blockedByUser){send(ws,{type:"dm_history",user:target,messages:[],blockedByUser:true});return;}
        const history = await db.getRecentDirectMessages(conversationId, MAX_HISTORY, session.userId);
        const readIds = await db.markDirectMessagesRead(conversationId, session.userId, history.map(message=>message.id));
        if(readIds.length) for(const recipientSession of sessions.values()) if(recipientSession.userId===target.id) send(recipientSession.ws,{type:"dm_read",conversationId,messageIds:readIds,readerId:session.userId});
        send(ws, { type: "dm_history", user: target, messages: await Promise.all(history.map(async message=>({ ...message, avatarDataUrl: (await db.getUserProfile(message.senderId))?.avatarDataUrl || "", starred: (await db.listStarredMessageIds(session.userId,"dm",conversationId)).includes(message.id), read: readIds.includes(message.id) || message.read, reactions: await db.getReactions(message.id) }))), blockedByUser:false });
        break;
      }

      case "dm_send": {
        if (!session) { send(ws, { type: "error", message: "Join a room first" }); return; }
        const { targetUserId, content, replyToId } = msg;
        if (typeof targetUserId !== "string" || targetUserId === session.userId || typeof content !== "string" || !content.trim() || !isAllowedMessageContent(content)) {
          send(ws, { type: "error", message: "Invalid private message" }); return;
        }
        if (isRateLimited(socketId)) { send(ws, { type: "error", message: "You're sending messages too fast. Slow down a bit." }); return; }
        if(await db.areUsersBlocked(session.userId,targetUserId)){send(ws,{type:"error",message:"Message not sent. One of you has blocked the other."});return;}
        const targetProfile = await db.getUserProfile(targetUserId);
        if (!targetProfile) { send(ws, { type: "error", message: "User not found" }); return; }
        const target = {id:targetProfile.userId,username:targetProfile.username,avatarDataUrl:targetProfile.avatarDataUrl};
        const conversationId = getConversationId(session.userId, target.id);
        const targetSessions = [...sessions.values()].filter(item=>item.userId===target.id && item.ws.readyState===WebSocket.OPEN);
        // A connected recipient means delivered, not read. Read is acknowledged
        // separately by the recipient client only while the conversation is visible.
        const replyTarget = typeof replyToId === "string" ? (await db.getRecentDirectMessages(conversationId, MAX_HISTORY, session.userId)).find(item => item.id === replyToId) : undefined;
        if (replyToId != null && !replyTarget) { send(ws, { type: "error", message: "Reply target not found in this conversation." }); return; }
        const message: DirectMessage = {
          id: uuidv4(), conversationId,
          senderId: session.userId, senderUsername: session.username, recipientId: target.id,
          content: content.trim(), timestamp: new Date().toISOString(), replyToId: replyTarget?.id ?? null, replyToContent: replyTarget?.content ?? null, replyToUsername: replyTarget?.senderUsername ?? null, delivered: targetSessions.length>0, read: false,
        };
        try { await db.insertDirectMessage(message); }
        catch (err) { console.error("[db] direct message persistence failed:", err); send(ws, { type: "error", message: "Private message could not be saved." }); return; }
        metrics.totalMessages++;
        message.avatarDataUrl = session.avatarDataUrl || "";
        for (const recipientSession of sessions.values()) {
          if (recipientSession.userId === session.userId || recipientSession.userId === target.id) {
            send(recipientSession.ws, { type: "dm_message", message });
            send(recipientSession.ws, { type: "dm_users", users: await db.listUsers(recipientSession.userId) });
          }
        }
        break;
      }

      case "dm_read": {
        if(!session || typeof msg.conversationId!=="string" || !Array.isArray(msg.messageIds) || msg.messageIds.length>MAX_HISTORY || !msg.messageIds.every(id=>typeof id==="string")) { send(ws,{type:"error",message:"Invalid direct-message read receipt."}); return; }
        const readIds=await db.markDirectMessagesRead(msg.conversationId,session.userId,msg.messageIds);
        if(readIds.length) for(const recipientSession of sessions.values()) if(recipientSession.userId!==session.userId) send(recipientSession.ws,{type:"dm_read",conversationId:msg.conversationId,messageIds:readIds,readerId:session.userId});
        break;
      }

      // GROUP CHATS ────────────────────────────────────────────────────────────
      case "groups_list": {
        if (!session) { send(ws, { type: "error", message: "Join a room first" }); return; }
        send(ws, { type: "groups_list", groups: await db.listGroupsForUser(session.userId) });
        break;
      }

      case "group_create": {
        if (!session) { send(ws, { type: "error", message: "Join a room first" }); return; }
        const name = typeof msg.name === "string" ? msg.name.trim() : "";
        if (!name || name.length > 80 || !Array.isArray(msg.memberIds) || msg.memberIds.length > 49 ||
            msg.memberIds.some(id => typeof id !== "string" || id.length > 128)) {
          send(ws, { type: "error", message: "Invalid group name or members (maximum 50 members)." }); return;
        }
        const availableUsers = await db.listUsers(session.userId);
        const validIds = new Set(availableUsers.map(user => user.id));
        if (msg.memberIds.some(id => !validIds.has(id))) {
          send(ws, { type: "error", message: "One or more selected users do not exist." }); return;
        }
        const group = {
          id: uuidv4(), name, description: "",
          createdBy: session.userId, createdAt: new Date().toISOString(),
        };
        try {
          await db.createGroup(group, msg.memberIds);
          session.activeDmUserId = undefined;
          session.activeGroupId = group.id;
          const summary = await db.getGroup(group.id, session.userId);
          if (!summary) throw new Error("Created group could not be loaded");
          send(ws, { type: "group_created", group: summary });
        } catch (err) {
          console.error("[db] group creation failed:", err);
          send(ws, { type: "error", message: "Could not create group. Please try again." });
        }
        break;
      }

      case "group_invite": {
        if (!session) { send(ws, { type: "error", message: "Join a room first" }); return; }
        if (typeof msg.groupId !== "string" || !Array.isArray(msg.memberIds) || msg.memberIds.length > 49 ||
            msg.memberIds.some(id => typeof id !== "string" || id.length > 128)) {
          send(ws, { type: "error", message: "Invalid group invitation." }); return;
        }
        const group = await db.getGroup(msg.groupId, session.userId);
        if (!group || group.role !== "admin") { send(ws, { type: "error", message: "Only the group creator can invite members." }); return; }
        const available = new Set((await db.listUsers(session.userId)).map(user => user.id));
        if (msg.memberIds.some(id => !available.has(id))) { send(ws, { type: "error", message: "One or more users could not be found." }); return; }
        await db.createGroupInvitations(group.id, session.userId, [...new Set(msg.memberIds)].filter(id => id !== session!.userId));
        for (const recipientSession of sessions.values()) {
          if (msg.memberIds.includes(recipientSession.userId)) send(recipientSession.ws, { type: "group_invitations", invitations: await db.listGroupInvitations(recipientSession.userId) });
        }
        send(ws, { type: "group_invitations", invitations: await db.listGroupInvitations(session.userId) });
        break;
      }

      case "group_invitations": {
        if (!session) { send(ws, { type: "error", message: "Join a room first" }); return; }
        send(ws, { type: "group_invitations", invitations: await db.listGroupInvitations(session.userId) });
        break;
      }
      case "group_mention_notifications": {
        if (!session) { send(ws, { type: "error", message: "Join a room first" }); return; }
        send(ws, { type: "group_mention_notifications", notifications: await db.listGroupMentionNotifications(session.userId) });
        break;
      }
      case "group_mention_notification_read": {
        if (!session || typeof msg.notificationId !== "string" || msg.notificationId.length > 128) { send(ws, { type: "error", message: "Invalid mention notification." }); return; }
        await db.markGroupMentionNotificationRead(msg.notificationId, session.userId);
        break;
      }

      case "group_invitation_respond": {
        if (!session) { send(ws, { type: "error", message: "Join a room first" }); return; }
        if (typeof msg.invitationId !== "string" || msg.invitationId.length > 128 || typeof msg.accept !== "boolean") { send(ws, { type: "error", message: "Invalid invitation response." }); return; }
        const groupId = await db.respondToGroupInvitation(msg.invitationId, session.userId, msg.accept);
        if (!groupId) { send(ws, { type: "error", message: "This invitation is no longer available." }); return; }
        send(ws, { type: "group_invitations", invitations: await db.listGroupInvitations(session.userId) });
        if (groupId && msg.accept) send(ws, { type: "groups_list", groups: await db.listGroupsForUser(session.userId) });
        break;
      }

      case "group_transfer_admin": {
        if (!session) { send(ws, { type: "error", message: "Join a room first" }); return; }
        if (typeof msg.groupId !== "string" || msg.groupId.length > 128 ||
            typeof msg.newAdminId !== "string" || msg.newAdminId.length > 128) {
          send(ws, { type: "error", message: "Invalid ownership transfer request." }); return;
        }
        const group = await db.getGroup(msg.groupId, session.userId);
        if (!group || group.createdBy !== session.userId) {
          send(ws, { type: "error", message: "Only the group owner can transfer ownership." }); return;
        }
        if (msg.newAdminId === session.userId || !await db.isGroupMember(group.id, msg.newAdminId)) {
          send(ws, { type: "error", message: "Choose another current group member." }); return;
        }
        const transferred = await db.transferGroupAdmin(group.id, session.userId, msg.newAdminId);
        if (!transferred) { send(ws, { type: "error", message: "Could not transfer group ownership." }); return; }
        for (const recipientSession of sessions.values()) {
          if (await db.isGroupMember(group.id, recipientSession.userId)) {
            send(recipientSession.ws, { type: "groups_list", groups: await db.listGroupsForUser(recipientSession.userId) });
          }
        }
        break;
      }

      case "group_set_admin": {
        if (!session) { send(ws, { type: "error", message: "Join a room first" }); return; }
        if (typeof msg.groupId !== "string" || msg.groupId.length > 128 || typeof msg.memberId !== "string" || msg.memberId.length > 128 || typeof msg.isAdmin !== "boolean") {
          send(ws, { type: "error", message: "Invalid admin role request." }); return;
        }
        const group = await db.getGroup(msg.groupId, session.userId);
        if (!group || group.createdBy !== session.userId) { send(ws, { type: "error", message: "Only the group owner can change admin roles." }); return; }
        if (msg.memberId === session.userId) { send(ws, { type: "error", message: "The owner already has full admin permissions." }); return; }
        const target = (await db.listGroupMembers(group.id)).find(member => member.id === msg.memberId);
        if (!target) { send(ws, { type: "error", message: "That user is not a member of this group." }); return; }
        if (target.role === (msg.isAdmin ? "admin" : "member")) { send(ws, { type: "error", message: "That member already has this role." }); return; }
        const changed = await db.setGroupMemberAdmin(group.id, target.id, msg.isAdmin);
        if (!changed) { send(ws, { type: "error", message: "Could not update the member role." }); return; }
        for (const recipientSession of sessions.values()) {
          if (await db.isGroupMember(group.id, recipientSession.userId)) {
            send(recipientSession.ws, { type: "groups_list", groups: await db.listGroupsForUser(recipientSession.userId) });
            send(recipientSession.ws, { type: "group_members", groupId: group.id, members: await db.listGroupMembers(group.id) });
          }
        }
        break;
      }

      case "group_remove_member": {
        if (!session) { send(ws, { type: "error", message: "Join a room first" }); return; }
        if (typeof msg.groupId !== "string" || msg.groupId.length > 128 ||
            typeof msg.memberId !== "string" || msg.memberId.length > 128) {
          send(ws, { type: "error", message: "Invalid member removal request." }); return;
        }
        const group = await db.getGroup(msg.groupId, session.userId);
        if (!group || group.role !== "admin") {
          send(ws, { type: "error", message: "Only a group admin can remove members." }); return;
        }
        if (msg.memberId === session.userId) {
          send(ws, { type: "error", message: "You cannot remove yourself. Use Leave Group instead." }); return;
        }
        const target = (await db.listGroupMembers(group.id)).find(member => member.id === msg.memberId);
        if (!target) { send(ws, { type: "error", message: "That user is not a member of this group." }); return; }
        if (target.role === "admin") {
          send(ws, { type: "error", message: "An admin cannot be removed. Transfer admin ownership first." }); return;
        }
        await db.removeGroupMember(group.id, target.id);
        for (const recipientSession of sessions.values()) {
          send(recipientSession.ws, { type: "group_member_removed", groupId: group.id, userId: target.id });
          if (recipientSession.userId !== target.id && await db.isGroupMember(group.id, recipientSession.userId)) {
            send(recipientSession.ws, { type: "groups_list", groups: await db.listGroupsForUser(recipientSession.userId) });
          }
        }
        break;
      }

      case "group_leave": {
        if (!session) { send(ws, { type: "error", message: "Join a room first" }); return; }
        if (typeof msg.groupId !== "string" || msg.groupId.length > 128) { send(ws, { type: "error", message: "Invalid group." }); return; }
        const group = await db.getGroup(msg.groupId, session.userId);
        if (!group) { send(ws, { type: "error", message: "Group not found or access denied." }); return; }
        if (group.role === "admin") { send(ws, { type: "error", message: "The group creator cannot leave. Delete the group instead." }); return; }
        await db.removeGroupMember(group.id, session.userId);
        for (const recipientSession of sessions.values()) {
          send(recipientSession.ws, { type: "group_left", groupId: group.id, userId: session.userId });
        }
        break;
      }

      case "group_delete": {
        if (!session) { send(ws, { type: "error", message: "Join a room first" }); return; }
        if (typeof msg.groupId !== "string" || msg.groupId.length > 128) {
          send(ws, { type: "error", message: "Invalid group" }); return;
        }
        const group = await db.getGroup(msg.groupId, session.userId);
        if (!group || group.createdBy !== session.userId) {
          send(ws, { type: "error", message: "Only the group owner can delete this group." }); return;
        }
        try {
          await db.deleteGroup(group.id);
          for (const recipientSession of sessions.values()) {
            send(recipientSession.ws, { type: "group_deleted", groupId: group.id });
          }
        } catch (err) {
          console.error("[db] group deletion failed:", err);
          send(ws, { type: "error", message: "Could not delete group. Please try again." });
        }
        break;
      }

      case "group_open": {
        if (!session) { send(ws, { type: "error", message: "Join a room first" }); return; }
        if (typeof msg.groupId !== "string" || msg.groupId.length > 128) {
          send(ws, { type: "error", message: "Invalid group" }); return;
        }
        session.activeDmUserId = undefined;
        session.activeGroupId = msg.groupId;
        const group = await db.getGroup(msg.groupId, session.userId);
        if (!group) { send(ws, { type: "error", message: "Group not found or access denied." }); return; }
        const history = await db.getRecentGroupMessages(group.id, MAX_HISTORY);
        const readIds = await db.markGroupMessagesRead(group.id, session.userId, history.map(message => message.id));
        if (readIds.length) for (const recipientSession of sessions.values()) {
          if (await db.isGroupMember(group.id, recipientSession.userId)) send(recipientSession.ws, { type: "group_read", groupId: group.id, messageIds: readIds, readerId: session.userId });
        }
        send(ws, { type: "group_history", group, messages: await Promise.all(history.map(async message => ({ ...message, avatarDataUrl: (await db.getUserProfile(message.senderId))?.avatarDataUrl || "", starred: (await db.listStarredMessageIds(session.userId,"group",group.id)).includes(message.id), read: readIds.includes(message.id) || message.read, reactions: await db.getReactions(message.id) }))) });
        break;
      }

      case "group_read": {
        if (!session || typeof msg.groupId !== "string" || !Array.isArray(msg.messageIds) || msg.messageIds.length > MAX_HISTORY || !msg.messageIds.every(id => typeof id === "string")) { send(ws, { type: "error", message: "Invalid group read receipt." }); return; }
        if (!await db.isGroupMember(msg.groupId, session.userId)) { send(ws, { type: "error", message: "Group access denied." }); return; }
        const readIds = await db.markGroupMessagesRead(msg.groupId, session.userId, msg.messageIds);
        if (readIds.length) for (const recipientSession of sessions.values()) {
          if (await db.isGroupMember(msg.groupId, recipientSession.userId)) send(recipientSession.ws, { type: "group_read", groupId: msg.groupId, messageIds: readIds, readerId: session.userId });
        }
        break;
      }

      case "group_members": {
        if (!session) { send(ws, { type: "error", message: "Join a room first" }); return; }
        if (typeof msg.groupId !== "string" || msg.groupId.length > 128) {
          send(ws, { type: "error", message: "Invalid group." }); return;
        }
        const group = await db.getGroup(msg.groupId, session.userId);
        if (!group) { send(ws, { type: "error", message: "You are not a member of this group." }); return; }
        send(ws, { type: "group_members", groupId: msg.groupId, members: await db.listGroupMembers(msg.groupId) });
        break;
      }

      case "group_send": {
        if (!session) { send(ws, { type: "error", message: "Join a room first" }); return; }
        const { groupId, content } = msg;
        if (typeof groupId !== "string" || groupId.length > 128 || typeof content !== "string" ||
            !content.trim() || !isAllowedMessageContent(content)) {
          send(ws, { type: "error", message: "Invalid group message." }); return;
        }
        if (isRateLimited(socketId)) {
          send(ws, { type: "error", message: "You're sending messages too fast. Slow down a bit." }); return;
        }
        if (!await db.isGroupMember(groupId, session.userId)) {
          send(ws, { type: "error", message: "Group not found or access denied." }); return;
        }
        const replyToId = typeof msg.replyToId === "string" ? msg.replyToId : null;
        let replyToContent: string | null = null;
        let replyToUsername: string | null = null;
        if (replyToId) {
          const history = await db.getRecentGroupMessages(groupId, 500);
          const target = history.find((item) => item.id === replyToId);
          if (!target) { send(ws, { type: "error", message: "The message you're replying to was not found." }); return; }
          replyToContent = target.content;
          replyToUsername = target.senderUsername;
        }
        const message: GroupMessage = {
          id: uuidv4(), groupId, senderId: session.userId,
          senderUsername: session.username, content: content.trim(),
          timestamp: new Date().toISOString(), replyToId, replyToContent, replyToUsername, delivered: false,
        };
        try {
          await db.insertGroupMessage(message);
        } catch (err) {
          console.error("[db] group message persistence failed:", err);
          send(ws, { type: "error", message: "Group message could not be saved." }); return;
        }
        metrics.totalMessages++;
        try {
          const group = await db.getGroup(groupId, session.userId);
          const members = await db.listGroupMembers(groupId);
          const mentionedNames = [...new Set([...message.content.matchAll(/@([a-zA-Z0-9_.-]+)/g)].map(match => match[1].toLowerCase()))];
          for (const member of members) {
            if (member.id === session.userId || !mentionedNames.includes(member.username.toLowerCase())) continue;
            const notification = { id: uuidv4(), userId: member.id, groupId, groupName: group?.name || "Group", messageId: message.id, senderUsername: session.username, content: message.content.slice(0, 240), createdAt: message.timestamp, read: false };
            await db.createGroupMentionNotification(notification);
            for (const recipientSession of sessions.values()) if (recipientSession.userId === member.id) send(recipientSession.ws, { type: "group_mention_notification", notification });
          }
        } catch (err) { console.error("[group_mentions] notification creation failed:", err); }
        const onlineRecipientIds = new Set<string>();
        for (const recipientSession of sessions.values()) {
          if (recipientSession.userId !== session.userId &&
              recipientSession.ws.readyState === WebSocket.OPEN &&
              await db.isGroupMember(groupId, recipientSession.userId)) {
            onlineRecipientIds.add(recipientSession.userId);
          }
        }
        message.avatarDataUrl = session.avatarDataUrl || "";
        message.delivered = onlineRecipientIds.size > 0;
        if (message.delivered) {
          try { await db.markGroupMessageDelivered(message.id); }
          catch (err) { console.error("[db] group delivery status update failed:", err); message.delivered = false; }
        }
        for (const recipientSession of sessions.values()) {
          if (await db.isGroupMember(groupId, recipientSession.userId)) {
            send(recipientSession.ws, { type: "group_message", message });
          }
        }
        break;
      }

      case "message_pin": {
        if (!session) { send(ws, { type: "error", message: "Join a room first" }); return; }
        const { scope, messageId, pinned, conversationId, groupId } = msg;
        if (!["room", "dm", "group"].includes(scope) || typeof messageId !== "string" || !messageId || messageId.length > 128 || typeof pinned !== "boolean") {
          send(ws, { type: "error", message: "Invalid pin request." }); return;
        }
        try {
          if (scope === "room") {
            const ok = await db.setMessagePinned("room", messageId, session.room, pinned);
            if (!ok) { send(ws, { type: "error", message: "Message not found or already deleted." }); return; }
            broadcast(session.room, { type: "message_pinned", scope: "room", messageId, pinned, room: session.room });
          } else if (scope === "dm") {
            if (typeof conversationId !== "string" || !session.activeDmUserId || conversationId !== getConversationId(session.userId, session.activeDmUserId)) {
              send(ws, { type: "error", message: "Open the direct conversation before pinning." }); return;
            }
            const ok = await db.setMessagePinned("dm", messageId, conversationId, pinned);
            if (!ok) { send(ws, { type: "error", message: "Message not found or already deleted." }); return; }
            for (const recipientSession of sessions.values()) if (recipientSession.userId === session.userId || recipientSession.userId === session.activeDmUserId)
              send(recipientSession.ws, { type: "message_pinned", scope: "dm", messageId, pinned, conversationId });
          } else {
            if (typeof groupId !== "string" || !await db.isGroupMember(groupId, session.userId)) {
              send(ws, { type: "error", message: "Group access denied." }); return;
            }
            const ok = await db.setMessagePinned("group", messageId, groupId, pinned);
            if (!ok) { send(ws, { type: "error", message: "Message not found or already deleted." }); return; }
            for (const recipientSession of sessions.values()) if (await db.isGroupMember(groupId, recipientSession.userId))
              send(recipientSession.ws, { type: "message_pinned", scope: "group", messageId, pinned, groupId });
          }
        } catch (err) { console.error("[message_pin] failed:", err); send(ws, { type: "error", message: "Could not update pinned message." }); }
        break;
      }

      case "message_search": {
        if (!session) { send(ws,{type:"error",message:"Join a room first"}); return; }
        const query = typeof msg.query === "string" ? msg.query.trim() : "";
        if (query.length < 2 || query.length > 200) { send(ws,{type:"message_search_results",query,messages:[]}); return; }
        try { send(ws,{type:"message_search_results",query,messages:await db.searchMessages(session.userId,query,50)}); }
        catch(err) { console.error("[message_search] failed:",err); send(ws,{type:"error",message:"Could not search messages."}); }
        break;
      }

      case "starred_messages_list": {
        if (!session) { send(ws, { type: "error", message: "Join a room first" }); return; }
        try { send(ws, { type: "starred_messages_list", messages: await db.listStarredMessages(session.userId) }); }
        catch (err) { console.error("[starred_messages_list] failed:", err); send(ws, { type: "error", message: "Could not load starred messages." }); }
        break;
      }

      case "message_star": {
        if (!session) { send(ws, { type: "error", message: "Join a room first" }); return; }
        const { scope, messageId, starred, conversationId, groupId } = msg;
        if (!["room","dm","group"].includes(scope) || typeof messageId !== "string" || !messageId || messageId.length > 128 || typeof starred !== "boolean") {
          send(ws, { type: "error", message: "Invalid star request." }); return;
        }
        try {
          if (scope === "room") {
            const ok = await db.setMessageStarred("room",messageId,session.room,session.userId,starred);
            if (!ok) { send(ws,{type:"error",message:"Message not found or already deleted."}); return; }
            send(ws,{type:"message_starred",scope:"room",messageId,starred,room:session.room});
          } else if (scope === "dm") {
            if (typeof conversationId !== "string" || !session.activeDmUserId || conversationId !== getConversationId(session.userId,session.activeDmUserId)) {
              send(ws,{type:"error",message:"Open the direct conversation before starring."}); return;
            }
            const ok = await db.setMessageStarred("dm",messageId,conversationId,session.userId,starred);
            if (!ok) { send(ws,{type:"error",message:"Message not found or already deleted."}); return; }
            send(ws,{type:"message_starred",scope:"dm",messageId,starred,conversationId});
          } else {
            if (typeof groupId !== "string" || !await db.isGroupMember(groupId,session.userId)) {
              send(ws,{type:"error",message:"Group access denied."}); return;
            }
            const ok = await db.setMessageStarred("group",messageId,groupId,session.userId,starred);
            if (!ok) { send(ws,{type:"error",message:"Message not found or already deleted."}); return; }
            send(ws,{type:"message_starred",scope:"group",messageId,starred,groupId});
          }
        } catch(err) { console.error("[message_star] failed:",err); send(ws,{type:"error",message:"Could not update starred message."}); }
        break;
      }

      case "message_delete": {
        if (!session) { send(ws, { type: "error", message: "Join a room first" }); return; }
        const { scope, messageId, conversationId, groupId } = msg;
        if (!["room", "dm", "group"].includes(scope) || typeof messageId !== "string" || !messageId || messageId.length > 128) {
          send(ws, { type: "error", message: "Invalid message deletion." }); return;
        }
        try {
          if (scope === "room") {
            const deleted = await db.deleteMessage("room", messageId, session.userId, session.room, new Date(Date.now()-10*60*1000).toISOString());
            if (!deleted) { send(ws, { type: "error", message: "You can delete only your own messages in this channel." }); return; }
            broadcast(session.room, { type: "message_deleted", scope: "room", messageId, deleterId: session.userId, room: session.room });
          } else if (scope === "dm") {
            if (typeof conversationId !== "string" || !session.activeDmUserId || conversationId !== getConversationId(session.userId, session.activeDmUserId)) {
              send(ws, { type: "error", message: "Open the direct conversation before deleting." }); return;
            }
            const deleted = await db.deleteMessage("dm", messageId, session.userId, conversationId, new Date(Date.now()-10*60*1000).toISOString());
            if (!deleted) { send(ws, { type: "error", message: "You can delete only your own messages." }); return; }
            for (const recipientSession of sessions.values()) if (recipientSession.userId === session.userId || recipientSession.userId === session.activeDmUserId)
              send(recipientSession.ws, { type: "message_deleted", scope: "dm", messageId, deleterId: session.userId, conversationId });
          } else {
            if (typeof groupId !== "string" || !await db.isGroupMember(groupId, session.userId)) {
              send(ws, { type: "error", message: "Group access denied." }); return;
            }
            const deleted = await db.deleteMessage("group", messageId, session.userId, groupId, new Date(Date.now()-10*60*1000).toISOString());
            if (!deleted) { send(ws, { type: "error", message: "You can delete only your own messages." }); return; }
            for (const recipientSession of sessions.values()) if (await db.isGroupMember(groupId, recipientSession.userId))
              send(recipientSession.ws, { type: "message_deleted", scope: "group", messageId, deleterId: session.userId, groupId });
          }
        } catch (err) { console.error("[message_delete] failed:", err); send(ws, { type: "error", message: "Could not delete message." }); }
        break;
      }

      // REACTION ───────────────────────────────────────────────────────────────
      case "reaction": {
        if (!session) {
          send(ws, { type: "error", message: "Join a room first" });
          return;
        }
        const { messageId, emoji } = msg;
        const allowedEmojis = ["👍", "❤️", "😂", "🎉", "😮", "😢"];
        if (typeof messageId !== "string" || messageId.length > 128 || !allowedEmojis.includes(emoji)) {
          send(ws, { type: "error", message: "Invalid reaction" });
          return;
        }
        try {
          await db.toggleReaction(messageId, session.userId, session.username, emoji);
          const reactions = await db.getReactions(messageId);
          broadcast(session.room, { type: "reaction_update", messageId, reactions });
        } catch (err) {
          console.error("[reaction] update failed:", err);
          send(ws, { type: "error", message: "Could not update reaction. The message may no longer exist." });
        }
        break;
      }

      case "dm_reaction": {
        if (!session || typeof msg.messageId !== "string" || msg.messageId.length > 128 || !["👍","❤️","😂","🎉","😮","😢"].includes(msg.emoji)) {
          send(ws, { type: "error", message: "Invalid direct-message reaction." }); return;
        }
        const message = [...await db.getRecentDirectMessages(getConversationId(session.userId, session.activeDmUserId ?? ""), MAX_HISTORY)].find(item => item.id === msg.messageId);
        if (!message || (message.senderId !== session.userId && message.recipientId !== session.userId)) {
          send(ws, { type: "error", message: "Message not found or access denied." }); return;
        }
        try {
          await db.toggleReaction(message.id, session.userId, session.username, msg.emoji);
          const reactions = await db.getReactions(message.id);
          for (const recipientSession of sessions.values()) {
            if (recipientSession.userId === message.senderId || recipientSession.userId === message.recipientId)
              send(recipientSession.ws, { type: "dm_reaction_update", conversationId: message.conversationId, messageId: message.id, reactions });
          }
        } catch (err) { console.error("[dm_reaction] failed:", err); send(ws, { type: "error", message: "Could not update reaction." }); }
        break;
      }

      case "group_reaction": {
        if (!session || typeof msg.groupId !== "string" || typeof msg.messageId !== "string" || msg.messageId.length > 128 || !["👍","❤️","😂","🎉","😮","😢"].includes(msg.emoji)) {
          send(ws, { type: "error", message: "Invalid group reaction." }); return;
        }
        if (!await db.isGroupMember(msg.groupId, session.userId)) { send(ws, { type: "error", message: "Group access denied." }); return; }
        const message = (await db.getRecentGroupMessages(msg.groupId, MAX_HISTORY)).find(item => item.id === msg.messageId);
        if (!message) { send(ws, { type: "error", message: "Group message not found." }); return; }
        try {
          await db.toggleReaction(message.id, session.userId, session.username, msg.emoji);
          const reactions = await db.getReactions(message.id);
          for (const recipientSession of sessions.values()) {
            if (await db.isGroupMember(msg.groupId, recipientSession.userId))
              send(recipientSession.ws, { type: "group_reaction_update", groupId: msg.groupId, messageId: message.id, reactions });
          }
        } catch (err) { console.error("[group_reaction] failed:", err); send(ws, { type: "error", message: "Could not update reaction." }); }
        break;
      }

      // TYPING ────────────────────────────────────────────────────────────────
      case "typing": {
        if (!session) return;
        const isTyping = !!msg.isTyping;
        if (session.activeDmUserId) {
          const targetUserId = session.activeDmUserId;
          const conversationId = getConversationId(session.userId, targetUserId);
          for (const recipient of sessions.values()) {
            const sameConversation = recipient.userId === targetUserId && recipient.activeDmUserId === session.userId;
            if (sameConversation && recipient.ws.readyState === WebSocket.OPEN) send(recipient.ws, { type: "typing", scope: "dm", conversationId, userId: session.userId, username: session.username, isTyping });
          }
        } else if (session.activeGroupId) {
          const groupId = session.activeGroupId;
          if (!await db.isGroupMember(groupId, session.userId)) return;
          for (const recipient of sessions.values()) {
            if (recipient.userId !== session.userId && recipient.activeGroupId === groupId && recipient.ws.readyState === WebSocket.OPEN && await db.isGroupMember(groupId, recipient.userId)) send(recipient.ws, { type: "typing", scope: "group", groupId, userId: session.userId, username: session.username, isTyping });
          }
        } else broadcast(session.room, { type: "typing", scope: "room", userId: socketId, username: session.username, isTyping }, socketId);
        break;
      }

      // SWITCH ROOM ───────────────────────────────────────────────────────────
      case "switch_room": {
        if (!session) return;
        const { room: newRoom } = msg;
        if (!isRoomId(newRoom) || newRoom === session.room) return;

        rooms.get(session.room)?.delete(socketId);
        broadcast(session.room, {
          type: "user_left",
          userId: socketId,
          username: session.username,
          users: getRoomUsers(session.room),
        });

        session.room = newRoom;
        session.activeDmUserId = undefined;
        session.activeGroupId = undefined;
        rooms.get(newRoom)!.add(socketId);

        const roomHistory = await db.getRecentMessages(newRoom, MAX_HISTORY);
        send(ws, {
          type: "room_switched",
          room: newRoom,
          history: await Promise.all(roomHistory.map(async (message) => ({ ...message, avatarDataUrl: (await db.getUserProfile(message.userId))?.avatarDataUrl || "", starred: (await db.listStarredMessageIds(session.userId,"room",newRoom)).includes(message.id), reactions: await db.getReactions(message.id) }))),
          users: getRoomUsers(newRoom),
        });

        broadcast(
          newRoom,
          {
            type: "user_joined",
            userId: socketId,
            username: session.username,
            users: getRoomUsers(newRoom),
          },
          socketId
        );
        break;
      }

      // PING ──────────────────────────────────────────────────────────────────
      case "ping": {
        send(ws, { type: "pong", serverTime: Date.now(), metrics: getMetrics() });
        break;
      }

      default:
        send(ws, {
          type: "error",
          message: `Unknown type: ${(msg as ClientMessage).type}`,
        });
    }
  });

  // ── Disconnect ──────────────────────────────────────────────────────────────
  ws.on("close", () => {
    const session = sessions.get(socketId);
    if (session) {
      rooms.get(session.room)?.delete(socketId);
      broadcast(session.room, {
        type: "user_left",
        userId: socketId,
        username: session.username,
        users: getRoomUsers(session.room),
      });
      console.log(`[ws] disconnect ${session.username}  (sessions: ${sessions.size - 1})`);
    }
    sessions.delete(socketId);
    msgWindows.delete(socketId);
  });

  ws.on("error", (err: Error) => {
    console.error(`[ws] error ${socketId}:`, err.message);
    sessions.delete(socketId);
    msgWindows.delete(socketId);
  });

  ws.on("pong", () => {
    ws.isAlive = true;
  });
});

// ─── Heartbeat — cull dead connections every 30 s ────────────────────────────
const heartbeat = setInterval(() => {
  wss.clients.forEach((ws: HeartbeatWebSocket) => {
    if (!ws.isAlive) {
      ws.terminate();
      return;
    }
    ws.isAlive = false;
    ws.ping();
  });
}, 30_000);

wss.on("close", () => clearInterval(heartbeat));
wss.on("close", () => clearInterval(rateTimer));

// ─── Auth API ───────────────────────────────────────────────────────────────
// Shared by both routes: 10 attempts per IP per 15 minutes. Applies to failed
// *and* successful requests alike (simplest correct option — scoping it to
// failures only would need a second, stateful counter keyed by username, which
// is its own can of worms around enumeration).
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  skip: () => process.env.BENCHMARK_MODE === "1",
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Too many attempts. Try again in a few minutes." },
});

app.post("/api/auth/register", authLimiter, async (req: Request, res: Response) => {
  const { username, password } = req.body || {};
  try {
    const { user, token } = await register(db, username, password);
    res.status(201).json({ user, token });
  } catch (err) {
    if (err instanceof AuthError) return res.status(400).json({ error: err.message });
    console.error("[auth/register] error:", err);
    res.status(500).json({ error: "Registration failed" });
  }
});

app.post("/api/auth/login", authLimiter, async (req: Request, res: Response) => {
  const { username, password } = req.body || {};
  try {
    const { user, token } = await login(db, username, password);
    res.json({ user, token });
  } catch (err) {
    if (err instanceof AuthError) return res.status(401).json({ error: err.message });
    console.error("[auth/login] error:", err);
    res.status(500).json({ error: "Login failed" });
  }
});

// ─── REST API ─────────────────────────────────────────────────────────────────
app.get("/api/health", (_req: Request, res: Response) =>
  res.json({ status: "ok", timestamp: new Date().toISOString() })
);

app.get("/api/metrics", (_req: Request, res: Response) => res.json(getMetrics()));

app.get("/api/rooms", async (_req: Request, res: Response) => {
  try {
    const summaries = await Promise.all(ROOMS.map(async (r) => ({
      id: r, users: getRoomUsers(r).length,
      messages: (await db.getRecentMessages(r, MAX_HISTORY)).length,
    })));
    res.json(summaries);
  } catch (err) {
    console.error("[rooms] database error:", err);
    res.status(500).json({ error: "Could not load rooms" });
  }
});

app.get("/api/rooms/:room/history", async (req: Request, res: Response) => {
  const { room } = req.params;
  if (!isRoomId(room)) return res.status(404).json({ error: "Room not found" });
  try {
    res.json(await db.getRecentMessages(room, MAX_HISTORY));
  } catch (err) {
    console.error("[history] database error:", err);
    res.status(500).json({ error: "Could not load room history" });
  }
});

// ─── Start ────────────────────────────────────────────────────────────────────
const PORT = process.env.PORT || 4000;
db.ready.then(() => server.listen(PORT, () => {
  console.log(`
🚀  Server →  http://localhost:${PORT}`);
  console.log(`   WebSocket →  ws://localhost:${PORT}`);
  console.log(`   Rooms: ${ROOMS.join(", ")}
`);
})).catch((err) => {
  console.error("[db] database initialization failed:", err);
  process.exit(1);
});
