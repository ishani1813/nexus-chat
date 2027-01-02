import Database from "better-sqlite3";
import path from "path";
import fs from "fs";
import { Pool } from "pg";
import type { RoomId, ChatMessage } from "./types";

const DB_PATH = process.env.NEXUS_DB_PATH || path.join(__dirname, "..", "data", "nexus-chat.db");
type UserRow = { id: string; username: string; password_hash: string };
export type UserProfile = { userId: string; username: string; displayName: string; bio: string; status: string; avatarDataUrl: string };
export type ReactionRecord = { messageId: string; userId: string; username: string; emoji: string };
export type DirectMessage = { id: string; conversationId: string; senderId: string; senderUsername: string; avatarDataUrl?: string; recipientId: string; content: string; timestamp: string; replyToId?: string | null; replyToContent?: string | null; replyToUsername?: string | null; delivered?: boolean; read?: boolean; edited?: boolean; pinned?: boolean; starred?: boolean };
export type GroupSummary = { id: string; name: string; description: string; createdBy: string; createdAt: string; memberCount: number; role: "admin" | "member" };
export type GroupMessage = { id: string; groupId: string; senderId: string; senderUsername: string; avatarDataUrl?: string; content: string; timestamp: string; replyToId: string | null; replyToContent: string | null; replyToUsername: string | null; delivered?: boolean; read?: boolean; edited?: boolean; pinned?: boolean; starred?: boolean };
export type GroupMember = { id: string; username: string; role: "admin" | "member"; joinedAt: string; avatarDataUrl?: string };
export type GroupInvitation = { id: string; groupId: string; groupName: string; inviterId: string; inviterUsername: string; createdAt: string };
export type GroupMentionNotification = { id:string; userId:string; groupId:string; groupName:string; messageId:string; senderUsername:string; content:string; createdAt:string; read:boolean };
export type StarredMessageRecord = { id:string; scope:"room"|"dm"|"group"; scopeId:string; content:string; timestamp:string; senderUsername:string; contextName:string; otherUserId?:string };
export type MessageSearchRecord = { id:string; scope:"room"|"dm"|"group"; scopeId:string; content:string; timestamp:string; senderUsername:string; contextName:string; otherUserId?:string };

export interface Db {
  ready: Promise<void>;
  raw?: Database.Database;
  createUser(user: { id: string; username: string; passwordHash: string }): Promise<void>;
  findUserByUsername(username: string): Promise<UserRow | undefined>;
  listUsers(excludeUserId: string): Promise<Array<{ id: string; username: string; avatarDataUrl: string }>>;
  listBlockedUsers(userId: string): Promise<Array<{ id: string; username: string; avatarDataUrl: string }>>;
  areUsersBlocked(userA: string, userB: string): Promise<boolean>;
  isUserBlockedBy(userId: string, blockerId: string): Promise<boolean>;
  setUserBlocked(blockerId: string, blockedUserId: string, blocked: boolean): Promise<void>;
  listMutedConversations(userId: string): Promise<string[]>;
  setConversationMuted(userId: string, scope: 'dm'|'group', scopeId: string, muted: boolean): Promise<void>;
  listArchivedConversations(userId: string): Promise<string[]>;
  setConversationArchived(userId: string, scope: 'dm'|'group', scopeId: string, archived: boolean): Promise<void>;
  clearDirectConversation(userId: string, conversationId: string, clearedAt: string): Promise<void>;
  deleteDirectConversation(userId: string, otherUserId: string, deletedAt: string): Promise<void>;
  getUserProfile(userId: string): Promise<UserProfile | undefined>;
  updateUserProfile(userId: string, profile: { displayName: string; bio: string; status: string; avatarDataUrl: string }): Promise<UserProfile | undefined>;
  insertDirectMessage(message: DirectMessage): Promise<void>;
  editMessage(kind: "room" | "dm" | "group", messageId: string, userId: string, content: string, cutoff: string, scopeId: string): Promise<boolean>;
  deleteMessage(kind: "room" | "dm" | "group", messageId: string, userId: string, scopeId: string, cutoff: string): Promise<boolean>;
  setMessagePinned(kind: "room" | "dm" | "group", messageId: string, scopeId: string, pinned: boolean): Promise<boolean>;
  setMessageStarred(kind: "room" | "dm" | "group", messageId: string, scopeId: string, userId: string, starred: boolean): Promise<boolean>;
  listStarredMessageIds(userId: string, kind: "room" | "dm" | "group", scopeId: string): Promise<string[]>;
  listStarredMessages(userId: string): Promise<StarredMessageRecord[]>;
  searchMessages(userId: string, query: string, limit?: number): Promise<MessageSearchRecord[]>;
  getRecentDirectMessages(conversationId: string, limit?: number, userId?: string): Promise<DirectMessage[]>;
  markDirectMessagesRead(conversationId: string, readerId: string, messageIds: string[]): Promise<string[]>;
  markRoomMessagesRead(room: RoomId, readerId: string, messageIds: string[]): Promise<string[]>;
  markRoomMessageDelivered(messageId: string): Promise<void>;
  createGroup(group: { id: string; name: string; description: string; createdBy: string; createdAt: string }, memberIds: string[]): Promise<void>;
  listGroupsForUser(userId: string): Promise<GroupSummary[]>;
  isGroupMember(groupId: string, userId: string): Promise<boolean>;
  getGroup(groupId: string, userId: string): Promise<GroupSummary | undefined>;
  listGroupMembers(groupId: string): Promise<GroupMember[]>;
  deleteGroup(groupId: string): Promise<void>;
  addGroupMembers(groupId: string, memberIds: string[]): Promise<void>;
  removeGroupMember(groupId: string, userId: string): Promise<void>;
  transferGroupAdmin(groupId: string, currentAdminId: string, newAdminId: string): Promise<boolean>;
  setGroupMemberAdmin(groupId: string, userId: string, isAdmin: boolean): Promise<boolean>;
  createGroupInvitations(groupId: string, inviterId: string, memberIds: string[]): Promise<void>;
  listGroupInvitations(userId: string): Promise<GroupInvitation[]>;
  createGroupMentionNotification(notification: GroupMentionNotification): Promise<void>;
  listGroupMentionNotifications(userId: string): Promise<GroupMentionNotification[]>;
  markGroupMentionNotificationRead(notificationId: string, userId: string): Promise<void>;
  respondToGroupInvitation(invitationId: string, userId: string, accept: boolean): Promise<string | undefined>;
  insertGroupMessage(message: GroupMessage): Promise<void>;
  getRecentGroupMessages(groupId: string, limit?: number): Promise<GroupMessage[]>;
  markGroupMessageDelivered(messageId: string): Promise<void>;
  markGroupMessagesRead(groupId: string, readerId: string, messageIds: string[]): Promise<string[]>;
  insertMessage(message: ChatMessage): Promise<void>;
  getRecentMessages(room: RoomId, limit?: number): Promise<ChatMessage[]>;
  toggleReaction(messageId: string, userId: string, username: string, emoji: string): Promise<boolean>;
  getReactions(messageId: string): Promise<ReactionRecord[]>;
  close(): Promise<void>;
}

function createSqliteDb(dbPath: string): Db {
  if (dbPath !== ":memory:") fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const db = new Database(dbPath);
  db.pragma("journal_mode = WAL");
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, username TEXT UNIQUE NOT NULL, password_hash TEXT NOT NULL, created_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS user_profiles (user_id TEXT PRIMARY KEY, display_name TEXT NOT NULL, bio TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT '', avatar_data_url TEXT NOT NULL DEFAULT '');
    CREATE TABLE IF NOT EXISTS user_blocks (blocker_id TEXT NOT NULL, blocked_user_id TEXT NOT NULL, created_at TEXT NOT NULL, PRIMARY KEY (blocker_id, blocked_user_id));
    CREATE INDEX IF NOT EXISTS idx_user_blocks_blocked ON user_blocks (blocked_user_id);
    CREATE TABLE IF NOT EXISTS muted_conversations (user_id TEXT NOT NULL, scope TEXT NOT NULL, scope_id TEXT NOT NULL, created_at TEXT NOT NULL, PRIMARY KEY(user_id,scope,scope_id));
    CREATE TABLE IF NOT EXISTS archived_conversations (user_id TEXT NOT NULL, scope TEXT NOT NULL, scope_id TEXT NOT NULL, created_at TEXT NOT NULL, PRIMARY KEY(user_id,scope,scope_id));
    CREATE TABLE IF NOT EXISTS cleared_direct_conversations (user_id TEXT NOT NULL, conversation_id TEXT NOT NULL, cleared_at TEXT NOT NULL, PRIMARY KEY(user_id,conversation_id));
    CREATE TABLE IF NOT EXISTS deleted_direct_conversations (user_id TEXT NOT NULL, other_user_id TEXT NOT NULL, deleted_at TEXT NOT NULL, PRIMARY KEY(user_id,other_user_id));

    CREATE TABLE IF NOT EXISTS messages (id TEXT PRIMARY KEY, client_msg_id TEXT, user_id TEXT NOT NULL, username TEXT NOT NULL, room TEXT NOT NULL, content TEXT NOT NULL, timestamp TEXT NOT NULL, reply_to_id TEXT, delivered INTEGER NOT NULL DEFAULT 0, read INTEGER NOT NULL DEFAULT 0, edited INTEGER NOT NULL DEFAULT 0, deleted INTEGER NOT NULL DEFAULT 0, pinned INTEGER NOT NULL DEFAULT 0);
    CREATE INDEX IF NOT EXISTS idx_messages_room_timestamp ON messages (room, timestamp);
    CREATE INDEX IF NOT EXISTS idx_messages_reply_to ON messages (reply_to_id);
    CREATE TABLE IF NOT EXISTS direct_messages (id TEXT PRIMARY KEY, conversation_id TEXT NOT NULL, sender_id TEXT NOT NULL, sender_username TEXT NOT NULL, recipient_id TEXT NOT NULL, content TEXT NOT NULL, timestamp TEXT NOT NULL, delivered INTEGER NOT NULL DEFAULT 0, read INTEGER NOT NULL DEFAULT 0, edited INTEGER NOT NULL DEFAULT 0, deleted INTEGER NOT NULL DEFAULT 0, pinned INTEGER NOT NULL DEFAULT 0);
    CREATE INDEX IF NOT EXISTS idx_direct_messages_conversation_timestamp ON direct_messages (conversation_id, timestamp);
    CREATE TABLE IF NOT EXISTS groups (id TEXT PRIMARY KEY, name TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', created_by TEXT NOT NULL, created_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS group_members (group_id TEXT NOT NULL, user_id TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'member', joined_at TEXT NOT NULL, PRIMARY KEY (group_id, user_id));
    CREATE INDEX IF NOT EXISTS idx_group_members_user ON group_members (user_id);
    CREATE TABLE IF NOT EXISTS group_invitations (id TEXT PRIMARY KEY, group_id TEXT NOT NULL, inviter_id TEXT NOT NULL, invitee_id TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending', created_at TEXT NOT NULL, UNIQUE(group_id, invitee_id));
    CREATE INDEX IF NOT EXISTS idx_group_invitations_invitee ON group_invitations (invitee_id, status);
    CREATE TABLE IF NOT EXISTS group_mention_notifications (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, group_id TEXT NOT NULL, group_name TEXT NOT NULL, message_id TEXT NOT NULL, sender_username TEXT NOT NULL, content TEXT NOT NULL, created_at TEXT NOT NULL, read BOOLEAN NOT NULL DEFAULT FALSE);
    CREATE INDEX IF NOT EXISTS idx_group_mentions_user_created ON group_mention_notifications (user_id, created_at);

    CREATE TABLE IF NOT EXISTS group_messages (id TEXT PRIMARY KEY, group_id TEXT NOT NULL, sender_id TEXT NOT NULL, sender_username TEXT NOT NULL, content TEXT NOT NULL, timestamp TEXT NOT NULL, reply_to_id TEXT, reply_to_content TEXT, reply_to_username TEXT, delivered INTEGER NOT NULL DEFAULT 0, read INTEGER NOT NULL DEFAULT 0, edited INTEGER NOT NULL DEFAULT 0, deleted INTEGER NOT NULL DEFAULT 0, pinned INTEGER NOT NULL DEFAULT 0);
    CREATE INDEX IF NOT EXISTS idx_group_messages_group_timestamp ON group_messages (group_id, timestamp);
    CREATE TABLE IF NOT EXISTS reactions (message_id TEXT NOT NULL, user_id TEXT NOT NULL, username TEXT NOT NULL, emoji TEXT NOT NULL, created_at TEXT NOT NULL, PRIMARY KEY (message_id, user_id, emoji));
    CREATE INDEX IF NOT EXISTS idx_reactions_message ON reactions (message_id);
    CREATE TABLE IF NOT EXISTS starred_messages (user_id TEXT NOT NULL, scope TEXT NOT NULL, scope_id TEXT NOT NULL, message_id TEXT NOT NULL, created_at TEXT NOT NULL, PRIMARY KEY(user_id, message_id));
    CREATE INDEX IF NOT EXISTS idx_starred_messages_user ON starred_messages (user_id, created_at);
  `);
  const profileColumns = db.prepare("PRAGMA table_info(user_profiles)").all() as Array<{name:string}>;
  if (!profileColumns.some(column=>column.name==="avatar_data_url")) db.exec("ALTER TABLE user_profiles ADD COLUMN avatar_data_url TEXT NOT NULL DEFAULT ''");
  const messageColumns = db.prepare("PRAGMA table_info(messages)").all() as Array<{ name: string }>;
  if (!messageColumns.some((column) => column.name === "reply_to_id")) {
    db.exec("ALTER TABLE messages ADD COLUMN reply_to_id TEXT");
  }
  db.exec("CREATE INDEX IF NOT EXISTS idx_messages_reply_to ON messages (reply_to_id)");
  for (const name of ["delivered","read","edited","deleted","pinned"]) if (!messageColumns.some(column=>column.name===name)) db.exec(`ALTER TABLE messages ADD COLUMN ${name} INTEGER NOT NULL DEFAULT 0`);
  const directColumns = db.prepare("PRAGMA table_info(direct_messages)").all() as Array<{name:string}>;
  for (const name of ["delivered","read","edited","deleted","pinned"]) if (!directColumns.some(column=>column.name===name)) db.exec(`ALTER TABLE direct_messages ADD COLUMN ${name} INTEGER NOT NULL DEFAULT 0`);
  for (const name of ["reply_to_id","reply_to_content","reply_to_username"]) if (!directColumns.some(column=>column.name===name)) db.exec(`ALTER TABLE direct_messages ADD COLUMN ${name} TEXT`);
  const groupMessageColumns = db.prepare("PRAGMA table_info(group_messages)").all() as Array<{ name: string }>;
  for (const name of ["reply_to_id", "reply_to_content", "reply_to_username"]) {
    if (!groupMessageColumns.some((column) => column.name === name)) db.exec(`ALTER TABLE group_messages ADD COLUMN ${name} TEXT`);
  }
  if (!groupMessageColumns.some((column) => column.name === "delivered")) db.exec("ALTER TABLE group_messages ADD COLUMN delivered INTEGER NOT NULL DEFAULT 0");
  if (!groupMessageColumns.some((column) => column.name === "read")) db.exec("ALTER TABLE group_messages ADD COLUMN read INTEGER NOT NULL DEFAULT 0");
  if (!groupMessageColumns.some((column) => column.name === "edited")) db.exec("ALTER TABLE group_messages ADD COLUMN edited INTEGER NOT NULL DEFAULT 0");
  if (!groupMessageColumns.some((column) => column.name === "deleted")) db.exec("ALTER TABLE group_messages ADD COLUMN deleted INTEGER NOT NULL DEFAULT 0");
  if (!groupMessageColumns.some((column) => column.name === "pinned")) db.exec("ALTER TABLE group_messages ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0");
  return {
    ready: Promise.resolve(), raw: db,
    async createUser(user) {
      db.prepare("INSERT INTO users (id, username, password_hash, created_at) VALUES (?, ?, ?, ?)").run(user.id, user.username, user.passwordHash, new Date().toISOString());
    },
    async findUserByUsername(username) {
      return db.prepare("SELECT * FROM users WHERE username = ?").get(username) as UserRow | undefined;
    },
    async listUsers(excludeUserId) {
      return db.prepare("SELECT u.id,u.username,COALESCE(p.avatar_data_url,'') AS avatarDataUrl FROM users u LEFT JOIN user_profiles p ON p.user_id=u.id WHERE u.id <> ? AND NOT EXISTS (SELECT 1 FROM user_blocks b WHERE b.blocker_id=? AND b.blocked_user_id=u.id) AND NOT EXISTS (SELECT 1 FROM deleted_direct_conversations h WHERE h.user_id=? AND h.other_user_id=u.id AND NOT EXISTS (SELECT 1 FROM direct_messages dm WHERE ((dm.sender_id=? AND dm.recipient_id=u.id) OR (dm.sender_id=u.id AND dm.recipient_id=?)) AND dm.timestamp>h.deleted_at)) ORDER BY u.username").all(excludeUserId,excludeUserId,excludeUserId,excludeUserId,excludeUserId) as Array<{ id: string; username: string; avatarDataUrl: string }>;
    },
    async listBlockedUsers(userId) {
      return db.prepare("SELECT u.id,u.username,COALESCE(p.avatar_data_url,'') AS avatarDataUrl FROM user_blocks b JOIN users u ON u.id=b.blocked_user_id LEFT JOIN user_profiles p ON p.user_id=u.id WHERE b.blocker_id=? ORDER BY u.username").all(userId) as Array<{id:string;username:string;avatarDataUrl:string}>;
    },
    async areUsersBlocked(userA,userB) {
      return !!db.prepare("SELECT 1 FROM user_blocks WHERE (blocker_id=? AND blocked_user_id=?) OR (blocker_id=? AND blocked_user_id=?) LIMIT 1").get(userA,userB,userB,userA);
    },
    async isUserBlockedBy(userId,blockerId) {
      return !!db.prepare("SELECT 1 FROM user_blocks WHERE blocker_id=? AND blocked_user_id=? LIMIT 1").get(blockerId,userId);
    },
    async setUserBlocked(blockerId,blockedUserId,blocked) {
      if(blocked) db.prepare("INSERT OR IGNORE INTO user_blocks (blocker_id,blocked_user_id,created_at) VALUES (?,?,?)").run(blockerId,blockedUserId,new Date().toISOString());
      else db.prepare("DELETE FROM user_blocks WHERE blocker_id=? AND blocked_user_id=?").run(blockerId,blockedUserId);
    },
    async listMutedConversations(userId) { return (db.prepare("SELECT scope || ':' || scope_id AS key FROM muted_conversations WHERE user_id=?").all(userId) as Array<{key:string}>).map(row=>row.key); },
    async setConversationMuted(userId,scope,scopeId,muted) { if(muted) db.prepare("INSERT OR IGNORE INTO muted_conversations (user_id,scope,scope_id,created_at) VALUES (?,?,?,?)").run(userId,scope,scopeId,new Date().toISOString()); else db.prepare("DELETE FROM muted_conversations WHERE user_id=? AND scope=? AND scope_id=?").run(userId,scope,scopeId); },
    async listArchivedConversations(userId) { return (db.prepare("SELECT scope || ':' || scope_id AS key FROM archived_conversations WHERE user_id=?").all(userId) as Array<{key:string}>).map(row=>row.key); },
    async setConversationArchived(userId,scope,scopeId,archived) { if(archived) db.prepare("INSERT OR IGNORE INTO archived_conversations (user_id,scope,scope_id,created_at) VALUES (?,?,?,?)").run(userId,scope,scopeId,new Date().toISOString()); else db.prepare("DELETE FROM archived_conversations WHERE user_id=? AND scope=? AND scope_id=?").run(userId,scope,scopeId); },
    async clearDirectConversation(userId,conversationId,clearedAt) { db.prepare("INSERT INTO cleared_direct_conversations (user_id,conversation_id,cleared_at) VALUES (?,?,?) ON CONFLICT(user_id,conversation_id) DO UPDATE SET cleared_at=excluded.cleared_at").run(userId,conversationId,clearedAt); },
    async deleteDirectConversation(userId,otherUserId,deletedAt) { const conversationId=[userId,otherUserId].sort().join(":"); db.prepare("INSERT INTO cleared_direct_conversations (user_id,conversation_id,cleared_at) VALUES (?,?,?) ON CONFLICT(user_id,conversation_id) DO UPDATE SET cleared_at=excluded.cleared_at").run(userId,conversationId,deletedAt); db.prepare("INSERT INTO deleted_direct_conversations (user_id,other_user_id,deleted_at) VALUES (?,?,?) ON CONFLICT(user_id,other_user_id) DO UPDATE SET deleted_at=excluded.deleted_at").run(userId,otherUserId,deletedAt); db.prepare("DELETE FROM archived_conversations WHERE user_id=? AND scope='dm' AND scope_id=?").run(userId,otherUserId); db.prepare("DELETE FROM muted_conversations WHERE user_id=? AND scope='dm' AND scope_id=?").run(userId,otherUserId); },
    async getUserProfile(userId) {
      return db.prepare("SELECT u.id AS userId,u.username,COALESCE(p.display_name,u.username) AS displayName,COALESCE(p.bio,'') AS bio,COALESCE(p.status,'') AS status,COALESCE(p.avatar_data_url,'') AS avatarDataUrl FROM users u LEFT JOIN user_profiles p ON p.user_id=u.id WHERE u.id=?").get(userId) as UserProfile | undefined;
    },
    async updateUserProfile(userId,profile) {
      db.prepare("INSERT INTO user_profiles (user_id,display_name,bio,status,avatar_data_url) VALUES (?,?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET display_name=excluded.display_name,bio=excluded.bio,status=excluded.status,avatar_data_url=excluded.avatar_data_url").run(userId,profile.displayName,profile.bio,profile.status,profile.avatarDataUrl);
      return db.prepare("SELECT u.id AS userId,u.username,COALESCE(p.display_name,u.username) AS displayName,COALESCE(p.bio,'') AS bio,COALESCE(p.status,'') AS status,COALESCE(p.avatar_data_url,'') AS avatarDataUrl FROM users u LEFT JOIN user_profiles p ON p.user_id=u.id WHERE u.id=?").get(userId) as UserProfile | undefined;
    },
    async editMessage(kind, messageId, userId, content, cutoff, scopeId) {
      const table = kind === "room" ? "messages" : kind === "dm" ? "direct_messages" : "group_messages";
      const ownerColumn = kind === "room" ? "user_id" : "sender_id";
      const scopeColumn = kind === "room" ? "room" : kind === "dm" ? "conversation_id" : "group_id";
      const result = db.prepare(`UPDATE ${table} SET content=?, edited=1 WHERE id=? AND ${ownerColumn}=? AND timestamp>? AND ${scopeColumn}=?`).run(content,messageId,userId,cutoff,scopeId);
      return result.changes === 1;
    },
    async deleteMessage(kind, messageId, userId, scopeId, cutoff) {
      const table = kind === "room" ? "messages" : kind === "dm" ? "direct_messages" : "group_messages";
      const ownerColumn = kind === "room" ? "user_id" : "sender_id";
      const scopeColumn = kind === "room" ? "room" : kind === "dm" ? "conversation_id" : "group_id";
      const result = db.prepare(`UPDATE ${table} SET content='This message was deleted', deleted=1 WHERE id=? AND ${ownerColumn}=? AND ${scopeColumn}=? AND timestamp>? AND deleted=0`).run(messageId,userId,scopeId,cutoff);
      return result.changes === 1;
    },
    async setMessagePinned(kind,messageId,scopeId,pinned) {
      const table=kind==="room"?"messages":kind==="dm"?"direct_messages":"group_messages";
      const scopeColumn=kind==="room"?"room":kind==="dm"?"conversation_id":"group_id";
      const result=db.prepare(`UPDATE ${table} SET pinned=? WHERE id=? AND ${scopeColumn}=? AND deleted=0`).run(pinned?1:0,messageId,scopeId);
      return result.changes===1;
    },
    async setMessageStarred(kind,messageId,scopeId,userId,starred) {
      const table=kind==="room"?"messages":kind==="dm"?"direct_messages":"group_messages";
      const scopeColumn=kind==="room"?"room":kind==="dm"?"conversation_id":"group_id";
      if(starred){const exists=db.prepare(`SELECT 1 FROM ${table} WHERE id=? AND ${scopeColumn}=? AND deleted=0`).get(messageId,scopeId);if(!exists)return false;db.prepare("INSERT INTO starred_messages (user_id,scope,scope_id,message_id,created_at) VALUES (?,?,?,?,?) ON CONFLICT(user_id,message_id) DO NOTHING").run(userId,kind,scopeId,messageId,new Date().toISOString());}
      else db.prepare("DELETE FROM starred_messages WHERE user_id=? AND message_id=? AND scope=? AND scope_id=?").run(userId,messageId,kind,scopeId);
      return true;
    },
    async listStarredMessageIds(userId,kind,scopeId) {return (db.prepare("SELECT message_id FROM starred_messages WHERE user_id=? AND scope=? AND scope_id=? ORDER BY created_at DESC").all(userId,kind,scopeId) as Array<{message_id:string}>).map(row=>row.message_id);},
    async listStarredMessages(userId) { const sql = "SELECT sm.message_id AS id,sm.scope,sm.scope_id AS scopeId,m.content,m.timestamp,m.username AS senderUsername,sm.scope_id AS contextName,NULL AS otherUserId FROM starred_messages sm JOIN messages m ON m.id=sm.message_id WHERE sm.user_id=? AND sm.scope='room' AND m.deleted=0 UNION ALL SELECT sm.message_id AS id,sm.scope,sm.scope_id AS scopeId,m.content,m.timestamp,m.sender_username AS senderUsername,u.username AS contextName,u.id AS otherUserId FROM starred_messages sm JOIN direct_messages m ON m.id=sm.message_id JOIN users u ON u.id=CASE WHEN m.sender_id=? THEN m.recipient_id ELSE m.sender_id END WHERE sm.user_id=? AND sm.scope='dm' AND m.deleted=0 AND (m.sender_id=? OR m.recipient_id=?) AND m.timestamp>COALESCE((SELECT cleared_at FROM cleared_direct_conversations WHERE user_id=? AND conversation_id=m.conversation_id),'') UNION ALL SELECT sm.message_id AS id,sm.scope,sm.scope_id AS scopeId,m.content,m.timestamp,m.sender_username AS senderUsername,g.name AS contextName,NULL AS otherUserId FROM starred_messages sm JOIN group_messages m ON m.id=sm.message_id JOIN groups g ON g.id=m.group_id JOIN group_members gm ON gm.group_id=g.id AND gm.user_id=? WHERE sm.user_id=? AND sm.scope='group' AND m.deleted=0 ORDER BY timestamp DESC"; return db.prepare(sql).all(userId,userId,userId,userId,userId,userId,userId,userId) as StarredMessageRecord[]; },
    async searchMessages(userId, query, limit=50) {
      const term = `%${query.toLowerCase()}%`;
      const rows = db.prepare(`SELECT * FROM (
        SELECT m.id,'room' AS scope,m.room AS scopeId,m.content,m.timestamp,m.username AS senderUsername,m.room AS contextName,NULL AS otherUserId FROM messages m WHERE m.deleted=0 AND lower(m.content) LIKE ?
        UNION ALL
        SELECT m.id,'dm' AS scope,m.conversation_id AS scopeId,m.content,m.timestamp,m.sender_username AS senderUsername,u.username AS contextName,u.id AS otherUserId FROM direct_messages m JOIN users u ON u.id=CASE WHEN m.sender_id=? THEN m.recipient_id ELSE m.sender_id END WHERE m.deleted=0 AND (m.sender_id=? OR m.recipient_id=?) AND m.timestamp>COALESCE((SELECT cleared_at FROM cleared_direct_conversations WHERE user_id=? AND conversation_id=m.conversation_id),'') AND lower(m.content) LIKE ?
        UNION ALL
        SELECT m.id,'group' AS scope,m.group_id AS scopeId,m.content,m.timestamp,m.sender_username AS senderUsername,g.name AS contextName,NULL AS otherUserId FROM group_messages m JOIN groups g ON g.id=m.group_id JOIN group_members gm ON gm.group_id=m.group_id AND gm.user_id=? WHERE m.deleted=0 AND lower(m.content) LIKE ?
      ) ORDER BY timestamp DESC LIMIT ?`).all(term,userId,userId,userId,userId,term,userId,term,limit) as MessageSearchRecord[];
      return rows;
    },
    async insertDirectMessage(message) {
      db.prepare("INSERT INTO direct_messages (id, conversation_id, sender_id, sender_username, recipient_id, content, timestamp, delivered, read, reply_to_id, reply_to_content, reply_to_username) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").run(message.id, message.conversationId, message.senderId, message.senderUsername, message.recipientId, message.content, message.timestamp, message.delivered ? 1 : 0, message.read ? 1 : 0, message.replyToId ?? null, message.replyToContent ?? null, message.replyToUsername ?? null);
    },
    async getRecentDirectMessages(conversationId, limit = 100, userId) {
      const sql = "SELECT id, conversation_id AS conversationId, sender_id AS senderId, sender_username AS senderUsername, recipient_id AS recipientId, content, timestamp, reply_to_id AS replyToId, reply_to_content AS replyToContent, reply_to_username AS replyToUsername, delivered, read, edited, deleted, pinned FROM direct_messages WHERE conversation_id = ? " + (userId ? "AND timestamp > COALESCE((SELECT cleared_at FROM cleared_direct_conversations WHERE user_id=? AND conversation_id=?), '') " : "") + "ORDER BY timestamp DESC LIMIT ?";
      const params = userId ? [conversationId,userId,conversationId,limit] : [conversationId,limit];
      return (db.prepare(sql).all(...params) as DirectMessage[]).reverse();
    },
    async markDirectMessagesRead(conversationId, readerId, messageIds) { const ids:string[]=[]; const update=db.prepare("UPDATE direct_messages SET read=1 WHERE id=? AND conversation_id=? AND recipient_id=?"); for(const id of messageIds){const result=update.run(id,conversationId,readerId);if(result.changes)ids.push(id);} return ids; },
    async markRoomMessagesRead(room, readerId, messageIds) { const ids:string[]=[]; const update=db.prepare("UPDATE messages SET read=1 WHERE id=? AND room=? AND user_id<>?"); for(const id of messageIds){const result=update.run(id,room,readerId);if(result.changes)ids.push(id);} return ids; },
    async markRoomMessageDelivered(messageId) { db.prepare("UPDATE messages SET delivered=1 WHERE id=?").run(messageId); },
    async createGroup(group, memberIds) {
      const tx = db.transaction(() => {
        db.prepare("INSERT INTO groups (id, name, description, created_by, created_at) VALUES (?, ?, ?, ?, ?)").run(group.id, group.name, group.description, group.createdBy, group.createdAt);
        const add = db.prepare("INSERT INTO group_members (group_id, user_id, role, joined_at) VALUES (?, ?, ?, ?)");
        add.run(group.id, group.createdBy, "admin", group.createdAt);
        for (const userId of [...new Set(memberIds)].filter(id => id !== group.createdBy)) add.run(group.id, userId, "member", group.createdAt);
      });
      tx();
    },
    async listGroupsForUser(userId) {
      return db.prepare("SELECT g.id, g.name, g.description, g.created_by AS createdBy, g.created_at AS createdAt, (SELECT COUNT(*) FROM group_members m2 WHERE m2.group_id=g.id) AS memberCount, gm.role FROM groups g JOIN group_members gm ON gm.group_id=g.id WHERE gm.user_id=? ORDER BY g.created_at DESC").all(userId) as GroupSummary[];
    },
    async isGroupMember(groupId, userId) {
      return !!db.prepare("SELECT 1 FROM group_members WHERE group_id=? AND user_id=?").get(groupId, userId);
    },
    async getGroup(groupId, userId) {
      return db.prepare("SELECT g.id, g.name, g.description, g.created_by AS createdBy, g.created_at AS createdAt, (SELECT COUNT(*) FROM group_members m2 WHERE m2.group_id=g.id) AS memberCount, gm.role FROM groups g JOIN group_members gm ON gm.group_id=g.id WHERE g.id=? AND gm.user_id=?").get(groupId, userId) as GroupSummary | undefined;
    },
    async listGroupMembers(groupId) {
      return db.prepare("SELECT u.id,u.username,gm.role,gm.joined_at AS joinedAt,COALESCE(p.avatar_data_url,'') AS avatarDataUrl FROM group_members gm JOIN users u ON u.id=gm.user_id LEFT JOIN user_profiles p ON p.user_id=u.id WHERE gm.group_id=? ORDER BY CASE WHEN gm.role='admin' THEN 0 ELSE 1 END, u.username").all(groupId) as GroupMember[];
    },
    async addGroupMembers(groupId, memberIds) {
      const add = db.prepare("INSERT OR IGNORE INTO group_members (group_id,user_id,role,joined_at) VALUES (?,?,'member',?)");
      const tx = db.transaction(() => { for (const userId of memberIds) add.run(groupId,userId,new Date().toISOString()); });
      tx();
    },
    async removeGroupMember(groupId,userId) {
      db.prepare("DELETE FROM group_members WHERE group_id=? AND user_id=?").run(groupId,userId);
    },
    async transferGroupAdmin(groupId,currentAdminId,newAdminId) {
      const tx = db.transaction(() => {
        const target = db.prepare("SELECT 1 FROM group_members WHERE group_id=? AND user_id=?").get(groupId,newAdminId);
        if (!target || newAdminId === currentAdminId) return false;
        const currentOwner = db.prepare("SELECT 1 FROM groups WHERE id=? AND created_by=?").get(groupId,currentAdminId);
        if (!currentOwner) return false;
        db.prepare("UPDATE group_members SET role='admin' WHERE group_id=? AND user_id=?").run(groupId,newAdminId);
        db.prepare("UPDATE groups SET created_by=? WHERE id=?").run(newAdminId,groupId);
        return true;
      });
      return tx();
    },
    async setGroupMemberAdmin(groupId,userId,isAdmin) {
      const result = db.prepare("UPDATE group_members SET role=? WHERE group_id=? AND user_id=? AND user_id != (SELECT created_by FROM groups WHERE id=?)").run(isAdmin?"admin":"member",groupId,userId,groupId);
      return result.changes === 1;
    },
    async createGroupInvitations(groupId,inviterId,memberIds) {
      const add=db.prepare("INSERT INTO group_invitations (id,group_id,inviter_id,invitee_id,status,created_at) VALUES (?,?,?,?, 'pending',?) ON CONFLICT(group_id,invitee_id) DO NOTHING");
      const tx=db.transaction(()=>{for(const userId of [...new Set(memberIds)]) add.run(require("crypto").randomUUID(),groupId,inviterId,userId,new Date().toISOString());});tx();
    },
    async createGroupMentionNotification(notification) { db.prepare("INSERT INTO group_mention_notifications (id,user_id,group_id,group_name,message_id,sender_username,content,created_at,read) VALUES (?,?,?,?,?,?,?,?,0) ON CONFLICT(id) DO NOTHING").run(notification.id,notification.userId,notification.groupId,notification.groupName,notification.messageId,notification.senderUsername,notification.content,notification.createdAt); },
    async listGroupMentionNotifications(userId) { return db.prepare("SELECT id,user_id AS userId,group_id AS groupId,group_name AS groupName,message_id AS messageId,sender_username AS senderUsername,content,created_at AS createdAt,read FROM group_mention_notifications WHERE user_id=? ORDER BY created_at DESC LIMIT 50").all(userId) as GroupMentionNotification[]; },
    async markGroupMentionNotificationRead(notificationId,userId) { db.prepare("UPDATE group_mention_notifications SET read=1 WHERE id=? AND user_id=?").run(notificationId,userId); },
    async listGroupInvitations(userId) {
      return db.prepare("SELECT i.id,i.group_id AS groupId,g.name AS groupName,i.inviter_id AS inviterId,u.username AS inviterUsername,i.created_at AS createdAt FROM group_invitations i JOIN groups g ON g.id=i.group_id JOIN users u ON u.id=i.inviter_id WHERE i.invitee_id=? AND i.status='pending' ORDER BY i.created_at DESC").all(userId) as GroupInvitation[];
    },
    async respondToGroupInvitation(invitationId,userId,accept) {
      const tx=db.transaction(()=>{const row=db.prepare("SELECT group_id AS groupId FROM group_invitations WHERE id=? AND invitee_id=? AND status='pending'").get(invitationId,userId) as {groupId:string}|undefined;if(!row)return undefined;db.prepare("UPDATE group_invitations SET status=? WHERE id=?").run(accept?"accepted":"declined",invitationId);if(accept)db.prepare("INSERT OR IGNORE INTO group_members (group_id,user_id,role,joined_at) VALUES (?,?,'member',?)").run(row.groupId,userId,new Date().toISOString());return row.groupId;});return tx();
    },
    async deleteGroup(groupId) {
      const tx = db.transaction(() => {
        db.prepare("DELETE FROM group_messages WHERE group_id = ?").run(groupId);
        db.prepare("DELETE FROM group_members WHERE group_id = ?").run(groupId);
        db.prepare("DELETE FROM groups WHERE id = ?").run(groupId);
      });
      tx();
    },
    async insertGroupMessage(message) {
      db.prepare("INSERT INTO group_messages (id, group_id, sender_id, sender_username, content, timestamp, reply_to_id, reply_to_content, reply_to_username, delivered, read) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").run(message.id, message.groupId, message.senderId, message.senderUsername, message.content, message.timestamp, message.replyToId, message.replyToContent, message.replyToUsername, message.delivered ? 1 : 0, message.read ? 1 : 0);
    },
    async getRecentGroupMessages(groupId, limit=100) {
      return (db.prepare("SELECT id, group_id AS groupId, sender_id AS senderId, sender_username AS senderUsername, content, timestamp, reply_to_id AS replyToId, reply_to_content AS replyToContent, reply_to_username AS replyToUsername, delivered, read, edited, deleted, pinned FROM group_messages WHERE group_id=? ORDER BY timestamp DESC LIMIT ?").all(groupId,limit) as GroupMessage[]).reverse();
    },
    async markGroupMessageDelivered(messageId) { db.prepare("UPDATE group_messages SET delivered=1 WHERE id=?").run(messageId); },
    async markGroupMessagesRead(groupId, readerId, messageIds) { const ids: string[] = []; const update = db.prepare("UPDATE group_messages SET read=1 WHERE id=? AND group_id=? AND sender_id<>?"); for (const id of messageIds) { const result = update.run(id, groupId, readerId); if (result.changes) ids.push(id); } return ids; },
    async insertMessage(message) {
      db.prepare("INSERT INTO messages (id, client_msg_id, user_id, username, room, content, timestamp, reply_to_id, delivered, read) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").run(message.id, message.clientMsgId, message.userId, message.username, message.room, message.content, message.timestamp, message.replyToId ?? null, message.delivered ? 1 : 0, message.read ? 1 : 0);
    },
    async getRecentMessages(room, limit = 100) {
      const rows = db.prepare(`SELECT id, client_msg_id as clientMsgId, user_id as userId, username, room, content, timestamp, reply_to_id as replyToId, delivered, read, edited, deleted, pinned FROM messages WHERE room = ? ORDER BY timestamp DESC LIMIT ?`).all(room, limit) as ChatMessage[];
      return rows.reverse();
    },
    async toggleReaction(messageId, userId, username, emoji) {
      const existing = db.prepare("SELECT 1 FROM reactions WHERE message_id = ? AND user_id = ? AND emoji = ?").get(messageId, userId, emoji);
      if (existing) {
        db.prepare("DELETE FROM reactions WHERE message_id = ? AND user_id = ? AND emoji = ?").run(messageId, userId, emoji);
        return false;
      }
      const message = db.prepare("SELECT 1 FROM messages WHERE id = ? UNION ALL SELECT 1 FROM direct_messages WHERE id = ? UNION ALL SELECT 1 FROM group_messages WHERE id = ? LIMIT 1").get(messageId,messageId,messageId);
      if (!message) throw new Error("Message not found");
      db.prepare("INSERT INTO reactions (message_id, user_id, username, emoji, created_at) VALUES (?, ?, ?, ?, ?)").run(messageId, userId, username, emoji, new Date().toISOString());
      return true;
    },
    async getReactions(messageId) {
      return db.prepare("SELECT message_id AS messageId, user_id AS userId, username, emoji FROM reactions WHERE message_id = ? ORDER BY created_at").all(messageId) as ReactionRecord[];
    },
    async close() { db.close(); },
  };
}

function createPostgresDb(connectionString: string): Db {
  const pool = new Pool({ connectionString, max: 5, idleTimeoutMillis: 30000 });
  const ready = pool.query(`
    CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, username TEXT UNIQUE NOT NULL, password_hash TEXT NOT NULL, created_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS user_profiles (user_id TEXT PRIMARY KEY, display_name TEXT NOT NULL, bio TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT '', avatar_data_url TEXT NOT NULL DEFAULT '');
    ALTER TABLE user_profiles ADD COLUMN IF NOT EXISTS avatar_data_url TEXT NOT NULL DEFAULT '';
    CREATE TABLE IF NOT EXISTS muted_conversations (user_id TEXT NOT NULL, scope TEXT NOT NULL, scope_id TEXT NOT NULL, created_at TEXT NOT NULL, PRIMARY KEY(user_id,scope,scope_id));
    CREATE TABLE IF NOT EXISTS archived_conversations (user_id TEXT NOT NULL, scope TEXT NOT NULL, scope_id TEXT NOT NULL, created_at TEXT NOT NULL, PRIMARY KEY(user_id,scope,scope_id));
    CREATE TABLE IF NOT EXISTS cleared_direct_conversations (user_id TEXT NOT NULL, conversation_id TEXT NOT NULL, cleared_at TEXT NOT NULL, PRIMARY KEY(user_id,conversation_id));
    CREATE TABLE IF NOT EXISTS deleted_direct_conversations (user_id TEXT NOT NULL, other_user_id TEXT NOT NULL, deleted_at TEXT NOT NULL, PRIMARY KEY(user_id,other_user_id));
    CREATE TABLE IF NOT EXISTS user_blocks (blocker_id TEXT NOT NULL, blocked_user_id TEXT NOT NULL, created_at TEXT NOT NULL, PRIMARY KEY (blocker_id, blocked_user_id));
    CREATE INDEX IF NOT EXISTS idx_user_blocks_blocked ON user_blocks (blocked_user_id);
    CREATE TABLE IF NOT EXISTS messages (id TEXT PRIMARY KEY, client_msg_id TEXT, user_id TEXT NOT NULL, username TEXT NOT NULL, room TEXT NOT NULL, content TEXT NOT NULL, timestamp TEXT NOT NULL, reply_to_id TEXT, delivered BOOLEAN NOT NULL DEFAULT FALSE, read BOOLEAN NOT NULL DEFAULT FALSE, edited BOOLEAN NOT NULL DEFAULT FALSE);
    CREATE INDEX IF NOT EXISTS idx_messages_room_timestamp ON messages (room, timestamp);
    CREATE TABLE IF NOT EXISTS direct_messages (id TEXT PRIMARY KEY, conversation_id TEXT NOT NULL, sender_id TEXT NOT NULL, sender_username TEXT NOT NULL, recipient_id TEXT NOT NULL, content TEXT NOT NULL, timestamp TEXT NOT NULL, delivered BOOLEAN NOT NULL DEFAULT FALSE, read BOOLEAN NOT NULL DEFAULT FALSE, edited BOOLEAN NOT NULL DEFAULT FALSE);
    CREATE INDEX IF NOT EXISTS idx_direct_messages_conversation_timestamp ON direct_messages (conversation_id, timestamp);
    CREATE TABLE IF NOT EXISTS groups (id TEXT PRIMARY KEY, name TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', created_by TEXT NOT NULL, created_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS group_members (group_id TEXT NOT NULL, user_id TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'member', joined_at TEXT NOT NULL, PRIMARY KEY (group_id, user_id));
    CREATE INDEX IF NOT EXISTS idx_group_members_user ON group_members (user_id);
    CREATE TABLE IF NOT EXISTS group_invitations (id TEXT PRIMARY KEY, group_id TEXT NOT NULL, inviter_id TEXT NOT NULL, invitee_id TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending', created_at TEXT NOT NULL, UNIQUE(group_id, invitee_id));
    CREATE INDEX IF NOT EXISTS idx_group_invitations_invitee ON group_invitations (invitee_id, status);
    CREATE TABLE IF NOT EXISTS group_mention_notifications (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, group_id TEXT NOT NULL, group_name TEXT NOT NULL, message_id TEXT NOT NULL, sender_username TEXT NOT NULL, content TEXT NOT NULL, created_at TEXT NOT NULL, read BOOLEAN NOT NULL DEFAULT FALSE);
    CREATE INDEX IF NOT EXISTS idx_group_mentions_user_created ON group_mention_notifications (user_id, created_at);
    CREATE TABLE IF NOT EXISTS group_messages (id TEXT PRIMARY KEY, group_id TEXT NOT NULL, sender_id TEXT NOT NULL, sender_username TEXT NOT NULL, content TEXT NOT NULL, timestamp TEXT NOT NULL, pinned BOOLEAN NOT NULL DEFAULT FALSE);
    CREATE INDEX IF NOT EXISTS idx_group_messages_group_timestamp ON group_messages (group_id, timestamp);
    CREATE TABLE IF NOT EXISTS reactions (message_id TEXT NOT NULL, user_id TEXT NOT NULL, username TEXT NOT NULL, emoji TEXT NOT NULL, created_at TEXT NOT NULL, PRIMARY KEY (message_id, user_id, emoji));
    CREATE INDEX IF NOT EXISTS idx_reactions_message ON reactions (message_id);
    CREATE TABLE IF NOT EXISTS starred_messages (user_id TEXT NOT NULL, scope TEXT NOT NULL, scope_id TEXT NOT NULL, message_id TEXT NOT NULL, created_at TEXT NOT NULL, PRIMARY KEY(user_id, message_id));
    CREATE INDEX IF NOT EXISTS idx_starred_messages_user ON starred_messages (user_id, created_at);
  `).then(async () => {
    await pool.query("ALTER TABLE direct_messages ADD COLUMN IF NOT EXISTS reply_to_id TEXT");
    await pool.query("ALTER TABLE direct_messages ADD COLUMN IF NOT EXISTS reply_to_content TEXT");
    await pool.query("ALTER TABLE direct_messages ADD COLUMN IF NOT EXISTS reply_to_username TEXT");
    await pool.query("ALTER TABLE group_messages ADD COLUMN IF NOT EXISTS reply_to_id TEXT");
    await pool.query("ALTER TABLE group_messages ADD COLUMN IF NOT EXISTS reply_to_content TEXT");
    await pool.query("ALTER TABLE group_messages ADD COLUMN IF NOT EXISTS reply_to_username TEXT");
    await pool.query("ALTER TABLE group_messages ADD COLUMN IF NOT EXISTS delivered BOOLEAN NOT NULL DEFAULT FALSE");
    await pool.query("ALTER TABLE group_messages ADD COLUMN IF NOT EXISTS read BOOLEAN NOT NULL DEFAULT FALSE");
    await pool.query("ALTER TABLE messages ADD COLUMN IF NOT EXISTS delivered BOOLEAN NOT NULL DEFAULT FALSE");
    await pool.query("ALTER TABLE messages ADD COLUMN IF NOT EXISTS read BOOLEAN NOT NULL DEFAULT FALSE");
    await pool.query("ALTER TABLE messages ADD COLUMN IF NOT EXISTS edited BOOLEAN NOT NULL DEFAULT FALSE");
    await pool.query("ALTER TABLE messages ADD COLUMN IF NOT EXISTS deleted BOOLEAN NOT NULL DEFAULT FALSE");
    await pool.query("ALTER TABLE direct_messages ADD COLUMN IF NOT EXISTS delivered BOOLEAN NOT NULL DEFAULT FALSE");
    await pool.query("ALTER TABLE direct_messages ADD COLUMN IF NOT EXISTS read BOOLEAN NOT NULL DEFAULT FALSE");
    await pool.query("ALTER TABLE direct_messages ADD COLUMN IF NOT EXISTS edited BOOLEAN NOT NULL DEFAULT FALSE");
    await pool.query("ALTER TABLE direct_messages ADD COLUMN IF NOT EXISTS deleted BOOLEAN NOT NULL DEFAULT FALSE");
    await pool.query("ALTER TABLE group_messages ADD COLUMN IF NOT EXISTS edited BOOLEAN NOT NULL DEFAULT FALSE");
    await pool.query("ALTER TABLE group_messages ADD COLUMN IF NOT EXISTS deleted BOOLEAN NOT NULL DEFAULT FALSE");
    await pool.query("ALTER TABLE messages ADD COLUMN IF NOT EXISTS pinned BOOLEAN NOT NULL DEFAULT FALSE");
    await pool.query("ALTER TABLE direct_messages ADD COLUMN IF NOT EXISTS pinned BOOLEAN NOT NULL DEFAULT FALSE");
    await pool.query("ALTER TABLE group_messages ADD COLUMN IF NOT EXISTS pinned BOOLEAN NOT NULL DEFAULT FALSE");
  });
  return {
    ready,
    async setMessagePinned(kind,messageId,scopeId,pinned) {
      await ready;
      const table=kind==="room"?"messages":kind==="dm"?"direct_messages":"group_messages";
      const scopeColumn=kind==="room"?"room":kind==="dm"?"conversation_id":"group_id";
      const result=await pool.query(`UPDATE ${table} SET pinned=$1 WHERE id=$2 AND ${scopeColumn}=$3 AND deleted=FALSE`,[pinned,messageId,scopeId]);
      return (result.rowCount??0)===1;
    },
    async setMessageStarred(kind,messageId,scopeId,userId,starred) {
      await ready;
      const table=kind==="room"?"messages":kind==="dm"?"direct_messages":"group_messages";
      const scopeColumn=kind==="room"?"room":kind==="dm"?"conversation_id":"group_id";
      const exists=await pool.query(`SELECT 1 FROM ${table} WHERE id=$1 AND ${scopeColumn}=$2 AND deleted=FALSE`,[messageId,scopeId]);
      if(starred){if(!exists.rowCount)return false;await pool.query("INSERT INTO starred_messages (user_id,scope,scope_id,message_id,created_at) VALUES ($1,$2,$3,$4,$5) ON CONFLICT(user_id,message_id) DO NOTHING",[userId,kind,scopeId,messageId,new Date().toISOString()]);}
      else await pool.query("DELETE FROM starred_messages WHERE user_id=$1 AND message_id=$2 AND scope=$3 AND scope_id=$4",[userId,messageId,kind,scopeId]);
      return true;
    },
    async listStarredMessageIds(userId,kind,scopeId) {
      await ready;const result=await pool.query<{message_id:string}>("SELECT message_id FROM starred_messages WHERE user_id=$1 AND scope=$2 AND scope_id=$3 ORDER BY created_at DESC",[userId,kind,scopeId]);return result.rows.map(row=>row.message_id);
    },
    async listStarredMessages(userId) { await ready; const sql = "SELECT sm.message_id AS id,sm.scope,sm.scope_id AS \"scopeId\",m.content,m.timestamp,m.username AS \"senderUsername\",sm.scope_id AS \"contextName\",NULL::text AS \"otherUserId\" FROM starred_messages sm JOIN messages m ON m.id=sm.message_id WHERE sm.user_id=$1 AND sm.scope='room' AND m.deleted=FALSE UNION ALL SELECT sm.message_id AS id,sm.scope,sm.scope_id AS \"scopeId\",m.content,m.timestamp,m.sender_username AS \"senderUsername\",u.username AS \"contextName\",u.id AS \"otherUserId\" FROM starred_messages sm JOIN direct_messages m ON m.id=sm.message_id JOIN users u ON u.id=CASE WHEN m.sender_id=$1 THEN m.recipient_id ELSE m.sender_id END WHERE sm.user_id=$1 AND sm.scope='dm' AND m.deleted=FALSE AND (m.sender_id=$1 OR m.recipient_id=$1) AND m.timestamp>COALESCE((SELECT cleared_at FROM cleared_direct_conversations WHERE user_id=$1 AND conversation_id=m.conversation_id),'') UNION ALL SELECT sm.message_id AS id,sm.scope,sm.scope_id AS \"scopeId\",m.content,m.timestamp,m.sender_username AS \"senderUsername\",g.name AS \"contextName\",NULL::text AS \"otherUserId\" FROM starred_messages sm JOIN group_messages m ON m.id=sm.message_id JOIN groups g ON g.id=m.group_id JOIN group_members gm ON gm.group_id=g.id AND gm.user_id=$1 WHERE sm.user_id=$1 AND sm.scope='group' AND m.deleted=FALSE ORDER BY timestamp DESC"; const result=await pool.query<StarredMessageRecord>(sql,[userId]); return result.rows; },
    async searchMessages(userId, query, limit=50) {
      await ready;
      const term = `%${query}%`;
      const sql = `SELECT * FROM (
        SELECT m.id,'room' AS scope,m.room AS "scopeId",m.content,m.timestamp,m.username AS "senderUsername",m.room AS "contextName",NULL::text AS "otherUserId" FROM messages m WHERE m.deleted=FALSE AND m.content NOT LIKE 'data:image/%' AND m.content ILIKE $1
        UNION ALL
        SELECT m.id,'dm' AS scope,m.conversation_id AS "scopeId",m.content,m.timestamp,m.sender_username AS "senderUsername",u.username AS "contextName",u.id AS "otherUserId" FROM direct_messages m JOIN users u ON u.id=CASE WHEN m.sender_id=$2 THEN m.recipient_id ELSE m.sender_id END WHERE m.deleted=FALSE AND (m.sender_id=$2 OR m.recipient_id=$2) AND m.timestamp>COALESCE((SELECT cleared_at FROM cleared_direct_conversations WHERE user_id=$2 AND conversation_id=m.conversation_id),'') AND m.content NOT LIKE 'data:image/%' AND m.content ILIKE $1
        UNION ALL
        SELECT m.id,'group' AS scope,m.group_id AS "scopeId",m.content,m.timestamp,m.sender_username AS "senderUsername",g.name AS "contextName",NULL::text AS "otherUserId" FROM group_messages m JOIN groups g ON g.id=m.group_id JOIN group_members gm ON gm.group_id=m.group_id AND gm.user_id=$2 WHERE m.deleted=FALSE AND m.content NOT LIKE 'data:image/%' AND m.content ILIKE $1
      ) results ORDER BY timestamp DESC LIMIT $3`;
      const result=await pool.query<MessageSearchRecord>(sql,[term,userId,limit]); return result.rows;
    },
    async createUser(user) {
      await ready;
      await pool.query("INSERT INTO users (id, username, password_hash, created_at) VALUES ($1, $2, $3, $4)", [user.id, user.username, user.passwordHash, new Date().toISOString()]);
    },
    async findUserByUsername(username) {
      await ready;
      const result = await pool.query<UserRow>("SELECT id, username, password_hash FROM users WHERE username = $1", [username]);
      return result.rows[0];
    },
    async listUsers(excludeUserId) {
      await ready;
      const result = await pool.query<{ id: string; username: string; avatarDataUrl: string }>(`SELECT u.id,u.username,COALESCE(p.avatar_data_url, '') AS "avatarDataUrl" FROM users u LEFT JOIN user_profiles p ON p.user_id=u.id WHERE u.id <> $1 AND NOT EXISTS (SELECT 1 FROM user_blocks b WHERE b.blocker_id=$1 AND b.blocked_user_id=u.id) AND NOT EXISTS (SELECT 1 FROM deleted_direct_conversations h WHERE h.user_id=$1 AND h.other_user_id=u.id AND NOT EXISTS (SELECT 1 FROM direct_messages dm WHERE ((dm.sender_id=$1 AND dm.recipient_id=u.id) OR (dm.sender_id=u.id AND dm.recipient_id=$1)) AND dm.timestamp>h.deleted_at)) ORDER BY u.username`, [excludeUserId]);
      return result.rows;
    },
    async listBlockedUsers(userId) {
      await ready;
      const result=await pool.query<{id:string;username:string;avatarDataUrl:string}>(`SELECT u.id,u.username,COALESCE(p.avatar_data_url,'') AS "avatarDataUrl" FROM user_blocks b JOIN users u ON u.id=b.blocked_user_id LEFT JOIN user_profiles p ON p.user_id=u.id WHERE b.blocker_id=$1 ORDER BY u.username`,[userId]);
      return result.rows;
    },
    async areUsersBlocked(userA,userB) {
      await ready;
      const result=await pool.query("SELECT 1 FROM user_blocks WHERE (blocker_id=$1 AND blocked_user_id=$2) OR (blocker_id=$2 AND blocked_user_id=$1) LIMIT 1",[userA,userB]);
      return (result.rowCount??0)>0;
    },
    async isUserBlockedBy(userId,blockerId) {
      await ready;
      const result=await pool.query("SELECT 1 FROM user_blocks WHERE blocker_id=$1 AND blocked_user_id=$2 LIMIT 1",[blockerId,userId]);
      return (result.rowCount??0)>0;
    },
    async setUserBlocked(blockerId,blockedUserId,blocked) {
      await ready;
      if(blocked) await pool.query("INSERT INTO user_blocks (blocker_id,blocked_user_id,created_at) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING",[blockerId,blockedUserId,new Date().toISOString()]);
      else await pool.query("DELETE FROM user_blocks WHERE blocker_id=$1 AND blocked_user_id=$2",[blockerId,blockedUserId]);
    },
    async listMutedConversations(userId) { await ready; const result=await pool.query<{key:string}>("SELECT scope || ':' || scope_id AS key FROM muted_conversations WHERE user_id=$1",[userId]); return result.rows.map(row=>row.key); },
    async setConversationMuted(userId,scope,scopeId,muted) { await ready; if(muted) await pool.query("INSERT INTO muted_conversations (user_id,scope,scope_id,created_at) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING",[userId,scope,scopeId,new Date().toISOString()]); else await pool.query("DELETE FROM muted_conversations WHERE user_id=$1 AND scope=$2 AND scope_id=$3",[userId,scope,scopeId]); },
    async listArchivedConversations(userId) { await ready; const result=await pool.query<{key:string}>("SELECT scope || ':' || scope_id AS key FROM archived_conversations WHERE user_id=$1",[userId]); return result.rows.map(row=>row.key); },
    async setConversationArchived(userId,scope,scopeId,archived) { await ready; if(archived) await pool.query("INSERT INTO archived_conversations (user_id,scope,scope_id,created_at) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING",[userId,scope,scopeId,new Date().toISOString()]); else await pool.query("DELETE FROM archived_conversations WHERE user_id=$1 AND scope=$2 AND scope_id=$3",[userId,scope,scopeId]); },
    async clearDirectConversation(userId,conversationId,clearedAt) { await ready; await pool.query("INSERT INTO cleared_direct_conversations (user_id,conversation_id,cleared_at) VALUES ($1,$2,$3) ON CONFLICT(user_id,conversation_id) DO UPDATE SET cleared_at=EXCLUDED.cleared_at",[userId,conversationId,clearedAt]); },
    async deleteDirectConversation(userId,otherUserId,deletedAt) { await ready; const conversationId=[userId,otherUserId].sort().join(":"); const client=await pool.connect(); try { await client.query("BEGIN"); await client.query("INSERT INTO cleared_direct_conversations (user_id,conversation_id,cleared_at) VALUES ($1,$2,$3) ON CONFLICT(user_id,conversation_id) DO UPDATE SET cleared_at=EXCLUDED.cleared_at",[userId,conversationId,deletedAt]); await client.query("INSERT INTO deleted_direct_conversations (user_id,other_user_id,deleted_at) VALUES ($1,$2,$3) ON CONFLICT(user_id,other_user_id) DO UPDATE SET deleted_at=EXCLUDED.deleted_at",[userId,otherUserId,deletedAt]); await client.query("DELETE FROM archived_conversations WHERE user_id=$1 AND scope='dm' AND scope_id=$2",[userId,otherUserId]); await client.query("DELETE FROM muted_conversations WHERE user_id=$1 AND scope='dm' AND scope_id=$2",[userId,otherUserId]); await client.query("COMMIT"); } catch(error) { await client.query("ROLLBACK"); throw error; } finally { client.release(); } },
    async getUserProfile(userId) {
      await ready;
      const result=await pool.query<UserProfile>(`SELECT u.id AS "userId",u.username,COALESCE(p.display_name,u.username) AS "displayName",COALESCE(p.bio,'') AS bio,COALESCE(p.status,'') AS status,COALESCE(p.avatar_data_url,'') AS "avatarDataUrl" FROM users u LEFT JOIN user_profiles p ON p.user_id=u.id WHERE u.id=$1`,[userId]);
      return result.rows[0];
    },
    async updateUserProfile(userId,profile) {
      await ready;
      await pool.query("INSERT INTO user_profiles (user_id,display_name,bio,status,avatar_data_url) VALUES ($1,$2,$3,$4,$5) ON CONFLICT(user_id) DO UPDATE SET display_name=EXCLUDED.display_name,bio=EXCLUDED.bio,status=EXCLUDED.status,avatar_data_url=EXCLUDED.avatar_data_url",[userId,profile.displayName,profile.bio,profile.status,profile.avatarDataUrl]);
      const result=await pool.query<UserProfile>(`SELECT u.id AS "userId",u.username,COALESCE(p.display_name,u.username) AS "displayName",COALESCE(p.bio,'') AS bio,COALESCE(p.status,'') AS status,COALESCE(p.avatar_data_url,'') AS "avatarDataUrl" FROM users u LEFT JOIN user_profiles p ON p.user_id=u.id WHERE u.id=$1`,[userId]);
      return result.rows[0];
    },
    async editMessage(kind, messageId, userId, content, cutoff, scopeId) {
      await ready;
      const table = kind === "room" ? "messages" : kind === "dm" ? "direct_messages" : "group_messages";
      const ownerColumn = kind === "room" ? "user_id" : "sender_id";
      const scopeColumn = kind === "room" ? "room" : kind === "dm" ? "conversation_id" : "group_id";
      const result = await pool.query(`UPDATE ${table} SET content=$1, edited=TRUE WHERE id=$2 AND ${ownerColumn}=$3 AND timestamp > $4 AND ${scopeColumn}=$5 RETURNING id`,[content,messageId,userId,cutoff,scopeId]);
      return (result.rowCount ?? 0) === 1;
    },
    async deleteMessage(kind, messageId, userId, scopeId, cutoff) {
      await ready;
      const table = kind === "room" ? "messages" : kind === "dm" ? "direct_messages" : "group_messages";
      const ownerColumn = kind === "room" ? "user_id" : "sender_id";
      const scopeColumn = kind === "room" ? "room" : kind === "dm" ? "conversation_id" : "group_id";
      const result = await pool.query(`UPDATE ${table} SET content='This message was deleted', deleted=TRUE WHERE id=$1 AND ${ownerColumn}=$2 AND ${scopeColumn}=$3 AND timestamp>$4 AND deleted=FALSE RETURNING id`,[messageId,userId,scopeId,cutoff]);
      return (result.rowCount ?? 0) === 1;
    },
    async insertDirectMessage(message) {
      await ready;
      await pool.query("INSERT INTO direct_messages (id, conversation_id, sender_id, sender_username, recipient_id, content, timestamp, delivered, read, reply_to_id, reply_to_content, reply_to_username) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)", [message.id, message.conversationId, message.senderId, message.senderUsername, message.recipientId, message.content, message.timestamp, message.delivered ?? false, message.read ?? false, message.replyToId ?? null, message.replyToContent ?? null, message.replyToUsername ?? null]);
    },
    async getRecentDirectMessages(conversationId, limit = 100, userId) {
      await ready;
      const sql = 'SELECT id, conversation_id AS "conversationId", sender_id AS "senderId", sender_username AS "senderUsername", recipient_id AS "recipientId", content, timestamp, reply_to_id AS "replyToId", reply_to_content AS "replyToContent", reply_to_username AS "replyToUsername", delivered, read, edited FROM direct_messages WHERE conversation_id = $1 ' + (userId ? "AND timestamp > COALESCE((SELECT cleared_at FROM cleared_direct_conversations WHERE user_id=$2 AND conversation_id=$1), '') " : "") + "ORDER BY timestamp DESC LIMIT $" + (userId ? "3" : "2");
      const params = userId ? [conversationId,userId,limit] : [conversationId,limit];
      const result = await pool.query<DirectMessage>(sql, params);
      return result.rows.reverse();
    },
    async markDirectMessagesRead(conversationId, readerId, messageIds) { await ready; if(!messageIds.length)return []; const result=await pool.query<{id:string}>("UPDATE direct_messages SET read=TRUE WHERE conversation_id=$1 AND recipient_id=$2 AND id=ANY($3::text[]) RETURNING id",[conversationId,readerId,messageIds]); return result.rows.map(row=>row.id); },
    async markRoomMessagesRead(room, readerId, messageIds) { await ready; if(!messageIds.length)return []; const result=await pool.query<{id:string}>("UPDATE messages SET read=TRUE WHERE room=$1 AND user_id<>$2 AND id=ANY($3::text[]) RETURNING id",[room,readerId,messageIds]); return result.rows.map(row=>row.id); },
    async markRoomMessageDelivered(messageId) { await ready; await pool.query("UPDATE messages SET delivered=TRUE WHERE id=$1",[messageId]); },
    async createGroup(group, memberIds) {
      await ready;
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        await client.query("INSERT INTO groups (id,name,description,created_by,created_at) VALUES ($1,$2,$3,$4,$5)",[group.id,group.name,group.description,group.createdBy,group.createdAt]);
        await client.query("INSERT INTO group_members (group_id,user_id,role,joined_at) VALUES ($1,$2,'admin',$3)",[group.id,group.createdBy,group.createdAt]);
        for (const userId of [...new Set(memberIds)].filter(id=>id!==group.createdBy)) await client.query("INSERT INTO group_members (group_id,user_id,role,joined_at) VALUES ($1,$2,'member',$3) ON CONFLICT DO NOTHING",[group.id,userId,group.createdAt]);
        await client.query("COMMIT");
      } catch(error) { await client.query("ROLLBACK"); throw error; } finally { client.release(); }
    },
    async listGroupsForUser(userId) {
      await ready;
      const result=await pool.query<GroupSummary>('SELECT g.id,g.name,g.description,g.created_by AS "createdBy",g.created_at AS "createdAt",(SELECT COUNT(*) FROM group_members m2 WHERE m2.group_id=g.id)::int AS "memberCount",gm.role FROM groups g JOIN group_members gm ON gm.group_id=g.id WHERE gm.user_id=$1 ORDER BY g.created_at DESC',[userId]);
      return result.rows;
    },
    async isGroupMember(groupId,userId) {
      await ready;
      const result=await pool.query("SELECT 1 FROM group_members WHERE group_id=$1 AND user_id=$2",[groupId,userId]);
      return (result.rowCount ?? 0) > 0;
    },
    async getGroup(groupId,userId) {
      await ready;
      const result=await pool.query<GroupSummary>('SELECT g.id,g.name,g.description,g.created_by AS "createdBy",g.created_at AS "createdAt",(SELECT COUNT(*) FROM group_members m2 WHERE m2.group_id=g.id)::int AS "memberCount",gm.role FROM groups g JOIN group_members gm ON gm.group_id=g.id WHERE g.id=$1 AND gm.user_id=$2',[groupId,userId]);
      return result.rows[0];
    },
    async listGroupMembers(groupId) {
      await ready;
      const result = await pool.query<GroupMember>(`SELECT u.id,u.username,gm.role,gm.joined_at AS "joinedAt",COALESCE(p.avatar_data_url, '') AS "avatarDataUrl" FROM group_members gm JOIN users u ON u.id=gm.user_id LEFT JOIN user_profiles p ON p.user_id=u.id WHERE gm.group_id=$1 ORDER BY CASE WHEN gm.role='admin' THEN 0 ELSE 1 END,u.username`,[groupId]);
      return result.rows;
    },
    async addGroupMembers(groupId, memberIds) {
      await ready;
      for (const userId of memberIds) await pool.query("INSERT INTO group_members (group_id,user_id,role,joined_at) VALUES ($1,$2,'member',$3) ON CONFLICT DO NOTHING",[groupId,userId,new Date().toISOString()]);
    },
    async removeGroupMember(groupId,userId) {
      await ready;
      await pool.query("DELETE FROM group_members WHERE group_id=$1 AND user_id=$2",[groupId,userId]);
    },
    async transferGroupAdmin(groupId,currentAdminId,newAdminId) {
      await ready;
      if (newAdminId === currentAdminId) return false;
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const target = await client.query("SELECT 1 FROM group_members WHERE group_id=$1 AND user_id=$2 FOR UPDATE",[groupId,newAdminId]);
        if (target.rowCount !== 1) { await client.query("ROLLBACK"); return false; }
        const owner = await client.query("SELECT 1 FROM groups WHERE id=$1 AND created_by=$2 FOR UPDATE",[groupId,currentAdminId]);
        if (owner.rowCount !== 1) { await client.query("ROLLBACK"); return false; }
        await client.query("UPDATE group_members SET role='admin' WHERE group_id=$1 AND user_id=$2",[groupId,newAdminId]);
        await client.query("UPDATE groups SET created_by=$1 WHERE id=$2",[newAdminId,groupId]);
        await client.query("COMMIT");
        return true;
      } catch(error) { await client.query("ROLLBACK"); throw error; }
      finally { client.release(); }
    },
    async setGroupMemberAdmin(groupId,userId,isAdmin) {
      await ready;
      const result = await pool.query("UPDATE group_members SET role=$1 WHERE group_id=$2 AND user_id=$3 AND user_id <> (SELECT created_by FROM groups WHERE id=$2)",[isAdmin?"admin":"member",groupId,userId]);
      return (result.rowCount ?? 0) === 1;
    },
    async createGroupInvitations(groupId,inviterId,memberIds) {
      await ready;for(const userId of [...new Set(memberIds)])await pool.query("INSERT INTO group_invitations (id,group_id,inviter_id,invitee_id,status,created_at) VALUES ($1,$2,$3,$4,'pending',$5) ON CONFLICT (group_id,invitee_id) DO NOTHING",[require("crypto").randomUUID(),groupId,inviterId,userId,new Date().toISOString()]);
    },
    async createGroupMentionNotification(notification) { await ready; await pool.query("INSERT INTO group_mention_notifications (id,user_id,group_id,group_name,message_id,sender_username,content,created_at,read) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,FALSE) ON CONFLICT(id) DO NOTHING",[notification.id,notification.userId,notification.groupId,notification.groupName,notification.messageId,notification.senderUsername,notification.content,notification.createdAt]); },
    async listGroupMentionNotifications(userId) { await ready; const result=await pool.query<GroupMentionNotification>('SELECT id,user_id AS "userId",group_id AS "groupId",group_name AS "groupName",message_id AS "messageId",sender_username AS "senderUsername",content,created_at AS "createdAt",read FROM group_mention_notifications WHERE user_id=$1 ORDER BY created_at DESC LIMIT 50',[userId]); return result.rows; },
    async markGroupMentionNotificationRead(notificationId,userId) { await ready; await pool.query("UPDATE group_mention_notifications SET read=TRUE WHERE id=$1 AND user_id=$2",[notificationId,userId]); },
    async listGroupInvitations(userId) {
      await ready;const result=await pool.query<GroupInvitation>('SELECT i.id,i.group_id AS "groupId",g.name AS "groupName",i.inviter_id AS "inviterId",u.username AS "inviterUsername",i.created_at AS "createdAt" FROM group_invitations i JOIN groups g ON g.id=i.group_id JOIN users u ON u.id=i.inviter_id WHERE i.invitee_id=$1 AND i.status=\'pending\' ORDER BY i.created_at DESC',[userId]);return result.rows;
    },
    async respondToGroupInvitation(invitationId,userId,accept) {
      await ready;const client=await pool.connect();try{await client.query("BEGIN");const result=await client.query<{group_id:string}>("SELECT group_id FROM group_invitations WHERE id=$1 AND invitee_id=$2 AND status='pending' FOR UPDATE",[invitationId,userId]);if(!result.rows[0]){await client.query("ROLLBACK");return undefined;}const groupId=result.rows[0].group_id;await client.query("UPDATE group_invitations SET status=$1 WHERE id=$2",[accept?"accepted":"declined",invitationId]);if(accept)await client.query("INSERT INTO group_members (group_id,user_id,role,joined_at) VALUES ($1,$2,'member',$3) ON CONFLICT DO NOTHING",[groupId,userId,new Date().toISOString()]);await client.query("COMMIT");return groupId;}catch(error){await client.query("ROLLBACK");throw error;}finally{client.release();}
    },
    async deleteGroup(groupId) {
      await ready;
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        await client.query("DELETE FROM group_messages WHERE group_id = $1", [groupId]);
        await client.query("DELETE FROM group_members WHERE group_id = $1", [groupId]);
        await client.query("DELETE FROM groups WHERE id = $1", [groupId]);
        await client.query("COMMIT");
      } catch (error) { await client.query("ROLLBACK"); throw error; }
      finally { client.release(); }
    },
    async insertGroupMessage(message) {
      await ready;
      await pool.query("INSERT INTO group_messages (id,group_id,sender_id,sender_username,content,timestamp,reply_to_id,reply_to_content,reply_to_username,delivered,read) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)",[message.id,message.groupId,message.senderId,message.senderUsername,message.content,message.timestamp,message.replyToId,message.replyToContent,message.replyToUsername,message.delivered ?? false,message.read ?? false]);
    },
    async getRecentGroupMessages(groupId,limit=100) {
      await ready;
      const result=await pool.query<GroupMessage>('SELECT id,group_id AS "groupId",sender_id AS "senderId",sender_username AS "senderUsername",content,timestamp,reply_to_id AS "replyToId",reply_to_content AS "replyToContent",reply_to_username AS "replyToUsername",delivered,read,edited FROM group_messages WHERE group_id=$1 ORDER BY timestamp DESC LIMIT $2',[groupId,limit]);
      return result.rows.reverse();
    },
    async markGroupMessageDelivered(messageId) { await ready; await pool.query("UPDATE group_messages SET delivered=TRUE WHERE id=$1",[messageId]); },
    async markGroupMessagesRead(groupId, readerId, messageIds) { await ready; if (!messageIds.length) return []; const result = await pool.query<{id:string}>("UPDATE group_messages SET read=TRUE WHERE group_id=$1 AND id=ANY($2::text[]) AND sender_id<>$3 RETURNING id",[groupId,messageIds,readerId]); return result.rows.map(row=>row.id); },
    async insertMessage(message) {
      await ready;
      await pool.query("INSERT INTO messages (id, client_msg_id, user_id, username, room, content, timestamp, reply_to_id, delivered, read) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)", [message.id, message.clientMsgId, message.userId, message.username, message.room, message.content, message.timestamp, message.replyToId ?? null, message.delivered ?? false, message.read ?? false]);
    },
    async getRecentMessages(room, limit = 100) {
      await ready;
      const result = await pool.query<ChatMessage>('SELECT id, client_msg_id AS "clientMsgId", user_id AS "userId", username, room, content, timestamp, reply_to_id AS "replyToId", delivered, read, edited FROM messages WHERE room = $1 ORDER BY timestamp DESC LIMIT $2', [room, limit]);
      return result.rows.reverse();
    },
    async toggleReaction(messageId, userId, username, emoji) {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const message = await client.query("SELECT id FROM messages WHERE id = $1 UNION ALL SELECT id FROM direct_messages WHERE id = $1 UNION ALL SELECT id FROM group_messages WHERE id = $1 LIMIT 1", [messageId]);
        if (message.rowCount === 0) throw new Error("Message not found");
        const existing = await client.query("DELETE FROM reactions WHERE message_id = $1 AND user_id = $2 AND emoji = $3 RETURNING message_id", [messageId, userId, emoji]);
        if (existing.rowCount === 0) {
          await client.query("INSERT INTO reactions (message_id, user_id, username, emoji, created_at) VALUES ($1, $2, $3, $4, $5) ON CONFLICT DO NOTHING", [messageId, userId, username, emoji, new Date().toISOString()]);
          await client.query("COMMIT");
          return true;
        }
        await client.query("COMMIT");
        return false;
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      } finally {
        client.release();
      }
    },
    async getReactions(messageId) {
      await ready;
      const result = await pool.query<ReactionRecord>('SELECT message_id AS "messageId", user_id AS "userId", username, emoji FROM reactions WHERE message_id = $1 ORDER BY created_at', [messageId]);
      return result.rows;
    },
    async close() { await pool.end(); },
  };
}

export function createDb(dbPath?: string): Db {
  if (dbPath !== undefined) return createSqliteDb(dbPath);
  if (process.env.DATABASE_URL) return createPostgresDb(process.env.DATABASE_URL);
  if (process.env.NODE_ENV === "production") throw new Error("DATABASE_URL must be configured in production");
  return createSqliteDb(DB_PATH);
}