import { useEffect, useRef, useCallback, useState } from "react";
import type { ConnState, Metrics, RoomId, ServerMessage } from "../types";

const WS_URL = import.meta.env.VITE_WS_URL || "ws://localhost:4000";
const MAX_RETRIES = 6;
const RETRY_BASE_MS = 1000;
const ACK_TIMEOUT_MS = 5000;
const PING_INTERVAL_MS = 15000;

interface UseWebSocketArgs {
  onMessage: (msg: ServerMessage) => void;
  onMetrics: (metrics: Metrics) => void;
}

interface PendingAck {
  resolve: (ack: Extract<ServerMessage, { type: "message_ack" }> | null) => void;
  ts: number;
}

interface ActiveSession {
  token: string;
  room: string;
}

export function useWebSocket({ onMessage, onMetrics }: UseWebSocketArgs) {
  const wsRef = useRef<WebSocket | null>(null);
  const retriesRef = useRef(0);
  const retryTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const pingTimer = useRef<ReturnType<typeof setInterval> | undefined>(undefined);
  const pendingAcks = useRef(new Map<string, PendingAck>());
  const activeSession = useRef<ActiveSession | null>(null);
  const onMessageRef = useRef(onMessage);
  const onMetricsRef = useRef(onMetrics);

  useEffect(() => {
    onMessageRef.current = onMessage;
  }, [onMessage]);
  useEffect(() => {
    onMetricsRef.current = onMetrics;
  }, [onMetrics]);

  const [state, setState] = useState<ConnState>("disconnected");
  const [socketId, setSocketId] = useState<string | null>(null);
  const [rtt, setRtt] = useState<number | null>(null);

  // ── Ping loop ────────────────────────────────────────────────────────────────
  const startPing = useCallback((ws: WebSocket) => {
    clearInterval(pingTimer.current);
    pingTimer.current = setInterval(() => {
      if (ws.readyState !== WebSocket.OPEN) return;
      const t0 = Date.now();

      const handler = (ev: MessageEvent) => {
        try {
          const msg: ServerMessage = JSON.parse(ev.data);
          if (msg.type !== "pong") return;
          setRtt(Date.now() - t0);
          onMetricsRef.current?.(msg.metrics);
          ws.removeEventListener("message", handler);
        } catch {
          /* ignore malformed frames */
        }
      };

      ws.addEventListener("message", handler);
      ws.send(JSON.stringify({ type: "ping" }));
      // Avoid accumulating a listener if a pong is lost.
      setTimeout(() => ws.removeEventListener("message", handler), 5000);
    }, PING_INTERVAL_MS);
  }, []);

  // ── Connect ──────────────────────────────────────────────────────────────────
  const connect = useCallback(() => {
    setState(retriesRef.current > 0 ? "reconnecting" : "connecting");

    const ws = new WebSocket(WS_URL);
    wsRef.current = ws;

    ws.onopen = () => {
      retriesRef.current = 0;
      setState("connected");
      startPing(ws);

      // A new WebSocket has a new server-side session. Restore authentication
      // and room membership before the user can resume sending messages.
      const session = activeSession.current;
      if (session && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({
          type: "join",
          token: session.token,
          room: session.room,
        }));
      }
    };

    ws.onmessage = (ev: MessageEvent) => {
      let msg: ServerMessage;
      try {
        msg = JSON.parse(ev.data);
      } catch {
        return;
      }

      if (msg.type === "welcome") {
        setSocketId(msg.socketId);
        onMetricsRef.current?.(msg.metrics);
      }

      if (msg.type === "message_ack") {
        const key = msg.clientMsgId ?? "";
        const pending = pendingAcks.current.get(key);
        if (pending) {
          setRtt(Date.now() - pending.ts);
          pending.resolve(msg);
          pendingAcks.current.delete(key);
        }
      }

      if (msg.type === "pong") return;
      onMessageRef.current?.(msg);
    };

    ws.onclose = (ev: CloseEvent) => {
      clearInterval(pingTimer.current);
      if (wsRef.current === ws) {
        wsRef.current = null;
        setSocketId(null);
      }

      // A pending ACK cannot be trusted after the transport is lost.
      // Resolve callers instead of leaving promises pending until timeout.
      pendingAcks.current.forEach((pending) => pending.resolve(null));
      pendingAcks.current.clear();

      setState("disconnected");
      if (!ev.wasClean && retriesRef.current < MAX_RETRIES) {
        const delay = RETRY_BASE_MS * Math.pow(2, retriesRef.current);
        retriesRef.current++;
        console.log(`[ws] retry #${retriesRef.current} in ${delay}ms`);
        retryTimer.current = setTimeout(connect, delay);
      }
    };

    ws.onerror = (err: Event) => console.error("[ws] error:", err);
  }, [startPing]);

  useEffect(() => {
    connect();
    return () => {
      clearInterval(pingTimer.current);
      clearTimeout(retryTimer.current);
      wsRef.current?.close();
      wsRef.current = null;
      pendingAcks.current.forEach((pending) => pending.resolve(null));
      pendingAcks.current.clear();
    };
  }, [connect]);

  // ── Public send helpers ───────────────────────────────────────────────────────
  const rawSend = useCallback((payload: Record<string, unknown>) => {
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify(payload));
      return true;
    }
    return false;
  }, []);

  /**
   * sendMessage — optimistic send with an ACK promise.
   * Resolves with the server ACK or null when delivery cannot be confirmed.
   */
  const sendMessage = useCallback(
    (content: string, clientMsgId: string, replyToId?: string | null) => {
      return new Promise<Extract<ServerMessage, { type: "message_ack" }> | null>((resolve) => {
        pendingAcks.current.set(clientMsgId, { resolve, ts: Date.now() });
        const ok = rawSend({ type: "message", content, clientMsgId, replyToId: replyToId ?? null });
        if (!ok) {
          pendingAcks.current.delete(clientMsgId);
          resolve(null);
          return;
        }
        setTimeout(() => {
          if (pendingAcks.current.has(clientMsgId)) {
            pendingAcks.current.delete(clientMsgId);
            resolve(null);
          }
        }, ACK_TIMEOUT_MS);
      });
    },
    [rawSend]
  );

  // Keep the intended authenticated room even while the socket is offline.
  // If join is requested during connection setup, onopen will perform it.
  const join = useCallback((token: string, room: string) => {
    activeSession.current = { token, room };
    return rawSend({ type: "join", token, room });
  }, [rawSend]);

  const switchRoom = useCallback((room: string) => {
    if (activeSession.current) activeSession.current.room = room;
    return rawSend({ type: "switch_room", room });
  }, [rawSend]);

  const logout = useCallback(() => {
    activeSession.current = null;
    clearTimeout(retryTimer.current);
    retriesRef.current = MAX_RETRIES;
    const ws = wsRef.current;
    wsRef.current = null;
    if (ws && ws.readyState < WebSocket.CLOSING) ws.close(1000, "User logged out");
    setSocketId(null);
    setState("disconnected");
  }, []);

  const requestUserProfile = useCallback(() => rawSend({type:"profile_get"}),[rawSend]);
  const viewUserProfile = useCallback((userId:string) => rawSend({type:"profile_view",userId}),[rawSend]);
  const updateUserProfile = useCallback((displayName:string,bio:string,status:string,avatarDataUrl:string) => rawSend({type:"profile_update",displayName,bio,status,avatarDataUrl}),[rawSend]);

  const sendTyping = useCallback(
    (isTyping: boolean) => rawSend({ type: "typing", isTyping }),
    [rawSend]
  );

  const deleteMessage = useCallback((scope:"room"|"dm"|"group",messageId:string,extra:{conversationId?:string;groupId?:string}={}) => rawSend({type:"message_delete",scope,messageId,...extra}),[rawSend]);
  const pinMessage = useCallback((scope:"room"|"dm"|"group",messageId:string,pinned:boolean,extra:{conversationId?:string;groupId?:string}={}) => rawSend({type:"message_pin",scope,messageId,pinned,...extra}),[rawSend]);
  const starMessage = useCallback((scope:"room"|"dm"|"group",messageId:string,starred:boolean,extra:{conversationId?:string;groupId?:string}={}) => rawSend({type:"message_star",scope,messageId,starred,...extra}),[rawSend]);
  const requestStarredMessages = useCallback(() => rawSend({type:"starred_messages_list"}),[rawSend]);
  const searchMessages = useCallback((query:string) => rawSend({type:"message_search",query}),[rawSend]);
  const editMessage = useCallback((scope:"room"|"dm"|"group",messageId:string,content:string,extra:{conversationId?:string;groupId?:string}={}) => rawSend({type:"message_edit",scope,messageId,content,...extra}),[rawSend]);

  const sendReaction = useCallback(
    (messageId: string, emoji: string) => rawSend({ type: "reaction", messageId, emoji }),
    [rawSend]
  );
  const requestDmUsers = useCallback(() => rawSend({ type: "dm_users" }), [rawSend]);
  const requestDmBlockList = useCallback(() => rawSend({ type: "dm_block_list" }), [rawSend]);
  const setDmBlocked = useCallback((targetUserId:string,blocked:boolean) => rawSend({type:"dm_block",targetUserId,blocked}),[rawSend]);
  const requestMutedConversations = useCallback(() => rawSend({type:"mute_list"}),[rawSend]);
  const setConversationMuted = useCallback((scope:"dm"|"group",scopeId:string,muted:boolean) => rawSend({type:"mute_set",scope,scopeId,muted}),[rawSend]);
  const requestArchivedConversations = useCallback(() => rawSend({type:"archive_list"}),[rawSend]);
  const setConversationArchived = useCallback((scope:"dm"|"group",scopeId:string,archived:boolean) => rawSend({type:"archive_set",scope,scopeId,archived}),[rawSend]);
  const clearDirectConversation = useCallback((targetUserId:string) => rawSend({type:"dm_clear",targetUserId}),[rawSend]);
  const deleteDirectConversation = useCallback((targetUserId:string) => rawSend({type:"dm_delete",targetUserId}),[rawSend]);
  const openDm = useCallback((targetUserId: string) => rawSend({ type: "dm_open", targetUserId }), [rawSend]);
  const sendDirectMessage = useCallback((targetUserId: string, content: string, replyToId?: string | null) => rawSend({ type: "dm_send", targetUserId, content, replyToId }), [rawSend]);
  const sendDmReaction = useCallback((messageId: string, emoji: string) => rawSend({ type: "dm_reaction", messageId, emoji }), [rawSend]);
  const sendGroupReaction = useCallback((groupId: string, messageId: string, emoji: string) => rawSend({ type: "group_reaction", groupId, messageId, emoji }), [rawSend]);
  const requestGroups = useCallback(() => rawSend({ type: "groups_list" }), [rawSend]);
  const createGroup = useCallback((name: string, memberIds: string[]) => rawSend({ type: "group_create", name, memberIds }), [rawSend]);
  const openGroup = useCallback((groupId: string) => rawSend({ type: "group_open", groupId }), [rawSend]);
  const requestGroupMembers = useCallback((groupId: string) => rawSend({ type: "group_members", groupId }), [rawSend]);
  const sendGroupMessage = useCallback((groupId: string, content: string, replyToId?: string | null) => rawSend({ type: "group_send", groupId, content, replyToId }), [rawSend]);
  const markGroupMessagesRead = useCallback((groupId: string, messageIds: string[]) => rawSend({ type: "group_read", groupId, messageIds }), [rawSend]);
  const markRoomMessagesRead = useCallback((room: RoomId, messageIds: string[]) => rawSend({ type: "room_read", room, messageIds }), [rawSend]);
  const markDirectMessagesRead = useCallback((conversationId: string, messageIds: string[]) => rawSend({ type: "dm_read", conversationId, messageIds }), [rawSend]);
  const deleteGroup = useCallback((groupId: string) => rawSend({ type: "group_delete", groupId }), [rawSend]);
  const inviteToGroup = useCallback((groupId: string, memberIds: string[]) => rawSend({ type: "group_invite", groupId, memberIds }), [rawSend]);
  const requestGroupInvitations = useCallback(() => rawSend({ type: "group_invitations" }), [rawSend]);
  const requestGroupMentionNotifications = useCallback(() => rawSend({ type: "group_mention_notifications" }), [rawSend]);
  const markGroupMentionNotificationRead = useCallback((notificationId:string) => rawSend({ type: "group_mention_notification_read", notificationId }), [rawSend]);
  const respondToGroupInvitation = useCallback((invitationId: string, accept: boolean) => rawSend({ type: "group_invitation_respond", invitationId, accept }), [rawSend]);
  const leaveGroup = useCallback((groupId: string) => rawSend({ type: "group_leave", groupId }), [rawSend]);
  const transferGroupAdmin = useCallback((groupId: string, newAdminId: string) => rawSend({ type: "group_transfer_admin", groupId, newAdminId }), [rawSend]);
  const removeGroupMember = useCallback((groupId: string, memberId: string) => rawSend({ type: "group_remove_member", groupId, memberId }), [rawSend]);
  const setGroupMemberAdmin = useCallback((groupId: string, memberId: string, isAdmin: boolean) => rawSend({ type: "group_set_admin", groupId, memberId, isAdmin }), [rawSend]);

  return { state, socketId, rtt, requestUserProfile, viewUserProfile, updateUserProfile, sendMessage, editMessage, deleteMessage, pinMessage, starMessage, requestStarredMessages, searchMessages, join, switchRoom, sendTyping, sendReaction, requestDmUsers, requestDmBlockList, setDmBlocked, requestMutedConversations, setConversationMuted, requestArchivedConversations, setConversationArchived, clearDirectConversation, deleteDirectConversation, openDm, sendDirectMessage, sendDmReaction, sendGroupReaction, requestGroups, createGroup, openGroup, requestGroupMembers, sendGroupMessage, markGroupMessagesRead, markRoomMessagesRead, markDirectMessagesRead, deleteGroup, inviteToGroup, requestGroupInvitations, requestGroupMentionNotifications, markGroupMentionNotificationRead, respondToGroupInvitation, leaveGroup, transferGroupAdmin, removeGroupMember, setGroupMemberAdmin, logout };
}
