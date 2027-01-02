import type WebSocket from "ws";

export const ROOMS = ["general", "engineering", "random", "design"] as const;
export type RoomId = (typeof ROOMS)[number];

export interface ChatMessage {
  id: string;
  clientMsgId: string | null;
  userId: string;
  username: string;
  room: RoomId;
  content: string;
  timestamp: string;
  replyToId: string | null;
  delivered?: boolean;
  read?: boolean;
  edited?: boolean;
  pinned?: boolean;
  avatarDataUrl?: string;
}

export interface UserSummary {
  id: string;
  username: string;
  connectedAt: string;
  avatarDataUrl?: string;
}

export interface AuthUser {
  id: string;
  username: string;
}

export interface Session {
  id: string;
  userId: string;
  ws: WebSocket;
  username: string;
  room: RoomId;
  connectedAt: string;
  msgCount: number;
  avatarDataUrl?: string;
  activeDmUserId?: string;
  activeGroupId?: string;
}

export interface Metrics {
  connectedUsers: number;
  activeRooms: number;
  totalMessages: number;
  successfulDeliveries: number;
  failedDeliveries: number;
  msgsPerHour: number;
  avgLatency: number;
  compressionRatio: number;
  uptimeSeconds: number;
}

// ── Messages the client sends to the server ──────────────────────────────────
export type ClientMessage =
  | { type: "profile_get" }
  | { type: "profile_view"; userId: string }
  | { type: "profile_update"; displayName:string; bio:string; status:string; avatarDataUrl:string }
  | { type: "join"; token: string; room: RoomId }
  | { type: "message"; content: string; clientMsgId?: string; replyToId?: string | null }
  | { type: "message_delete"; scope: "room" | "dm" | "group"; messageId: string; conversationId?: string; groupId?: string }
  | { type: "message_pin"; scope: "room" | "dm" | "group"; messageId: string; pinned: boolean; conversationId?: string; groupId?: string }
  | { type: "message_star"; scope: "room" | "dm" | "group"; messageId: string; starred: boolean; conversationId?: string; groupId?: string }
  | { type: "message_search"; query: string }
  | { type: "starred_messages_list" }
  | { type: "message_edit"; scope: "room" | "dm" | "group"; messageId: string; content: string; conversationId?: string; groupId?: string }
  | { type: "reaction"; messageId: string; emoji: string }
  | { type: "dm_reaction"; messageId: string; emoji: string }
  | { type: "group_reaction"; groupId: string; messageId: string; emoji: string }
  | { type: "typing"; isTyping?: boolean }
  | { type: "switch_room"; room: RoomId }
  | { type: "room_read"; room: RoomId; messageIds: string[] }
  | { type: "dm_users" }
  | { type: "dm_block_list" }
  | { type: "dm_block"; targetUserId: string; blocked: boolean }
  | { type: "mute_list" }
  | { type: "mute_set"; scope: "dm"|"group"; scopeId: string; muted: boolean }
  | { type: "archive_list" }
  | { type: "archive_set"; scope: "dm"|"group"; scopeId: string; archived: boolean }
  | { type: "dm_clear"; targetUserId: string }
  | { type: "dm_delete"; targetUserId: string }
  | { type: "dm_clear"; targetUserId: string }
  | { type: "dm_delete"; targetUserId: string }
  | { type: "dm_open"; targetUserId: string }
  | { type: "dm_send"; targetUserId: string; content: string; replyToId?: string | null }
  | { type: "dm_read"; conversationId: string; messageIds: string[] }
  | { type: "groups_list" }
  | { type: "group_create"; name: string; memberIds: string[] }
  | { type: "group_open"; groupId: string }
  | { type: "group_members"; groupId: string }
  | { type: "group_send"; groupId: string; content: string; replyToId?: string | null }
  | { type: "group_read"; groupId: string; messageIds: string[] }
  | { type: "group_delete"; groupId: string }
  | { type: "group_invite"; groupId: string; memberIds: string[] }
  | { type: "group_invitations" }
  | { type: "group_mention_notifications" }
  | { type: "group_mention_notification_read"; notificationId: string }
  | { type: "group_invitation_respond"; invitationId: string; accept: boolean }
  | { type: "group_leave"; groupId: string }
  | { type: "group_transfer_admin"; groupId: string; newAdminId: string }
  | { type: "group_remove_member"; groupId: string; memberId: string }
  | { type: "group_set_admin"; groupId: string; memberId: string; isAdmin: boolean }
  | { type: "ping" };

// ── Messages the server sends to the client ──────────────────────────────────
export type ServerMessage =
  | { type: "user_profile"; profile: import("./db").UserProfile }
  | { type: "user_avatar_updated"; userId: string; avatarDataUrl: string }
  | { type: "welcome"; socketId: string; rooms: readonly RoomId[]; metrics: Metrics }
  | {
      type: "joined";
      room: RoomId;
      username: string;
      history: ChatMessage[];
      users: UserSummary[];
      metrics: Metrics;
    }
  | { type: "message"; message: ChatMessage }
  | { type: "message_deleted"; scope: "room" | "dm" | "group"; messageId: string; deleterId: string; room?: RoomId; conversationId?: string; groupId?: string }
  | { type: "message_pinned"; scope: "room" | "dm" | "group"; messageId: string; pinned: boolean; room?: RoomId; conversationId?: string; groupId?: string }
  | { type: "message_starred"; scope: "room" | "dm" | "group"; messageId: string; starred: boolean; room?: RoomId; conversationId?: string; groupId?: string }
  | { type: "message_search_results"; query: string; messages: import("./db").MessageSearchRecord[] }
  | { type: "starred_messages_list"; messages: import("./db").StarredMessageRecord[] }
  | { type: "message_edited"; scope: "room" | "dm" | "group"; messageId: string; content: string; editorId: string; room?: RoomId; conversationId?: string; groupId?: string }
  | { type: "room_read"; room: RoomId; messageIds: string[]; readerId: string }
  | { type: "reaction_update"; messageId: string; reactions: import("./db").ReactionRecord[] }
  | {
      type: "message_ack";
      clientMsgId: string | null;
      serverId: string;
      delivered: number;
      timestamp: string;
    }
  | { type: "typing"; userId: string; username: string; isTyping: boolean; scope?: "room" | "dm" | "group"; conversationId?: string; groupId?: string }
  | { type: "room_switched"; room: RoomId; history: ChatMessage[]; users: UserSummary[] }
  | { type: "user_joined"; userId: string; username: string; users: UserSummary[] }
  | { type: "user_left"; userId: string; username: string; users: UserSummary[] }
  | { type: "pong"; serverTime: number; metrics: Metrics }
  | { type: "dm_users"; users: Array<{ id: string; username: string; avatarDataUrl: string }> }
  | { type: "dm_block_list"; users: Array<{ id: string; username: string; avatarDataUrl: string }> }
  | { type: "dm_block_updated"; blockerId: string; targetUserId: string; blocked: boolean }
  | { type: "muted_conversations"; keys: string[] }
  | { type: "mute_updated"; key: string; muted: boolean }
  | { type: "archived_conversations"; keys: string[] }
  | { type: "archive_updated"; key: string; archived: boolean }
  | { type: "dm_conversation_cleared"; otherUserId: string }
  | { type: "dm_conversation_deleted"; otherUserId: string }
  | { type: "dm_history"; user: { id: string; username: string; avatarDataUrl: string }; messages: import("./db").DirectMessage[]; blockedByUser?: boolean }
  | { type: "dm_message"; message: import("./db").DirectMessage }
  | { type: "dm_reaction_update"; conversationId: string; messageId: string; reactions: import("./db").ReactionRecord[] }
  | { type: "group_reaction_update"; groupId: string; messageId: string; reactions: import("./db").ReactionRecord[] }
  | { type: "dm_read"; conversationId: string; messageIds: string[]; readerId: string }
  | { type: "groups_list"; groups: import("./db").GroupSummary[] }
  | { type: "group_created"; group: import("./db").GroupSummary }
  | { type: "group_history"; group: import("./db").GroupSummary; messages: import("./db").GroupMessage[] }
  | { type: "group_members"; groupId: string; members: import("./db").GroupMember[] }
  | { type: "group_invitations"; invitations: import("./db").GroupInvitation[] }
  | { type: "group_mention_notifications"; notifications: import("./db").GroupMentionNotification[] }
  | { type: "group_mention_notification"; notification: import("./db").GroupMentionNotification }
  | { type: "group_message"; message: import("./db").GroupMessage }
  | { type: "group_read"; groupId: string; messageIds: string[]; readerId: string }
  | { type: "group_deleted"; groupId: string }
  | { type: "group_left"; groupId: string; userId: string }
  | { type: "group_member_removed"; groupId: string; userId: string }
  | { type: "error"; message: string };
