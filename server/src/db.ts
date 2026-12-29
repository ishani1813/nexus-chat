import Database from "better-sqlite3";
import path from "path";
import fs from "fs";
import { Pool } from "pg";
import type { RoomId, ChatMessage } from "./types";

const DB_PATH = process.env.NEXUS_DB_PATH || path.join(__dirname, "..", "data", "nexus-chat.db");
type UserRow = { id: string; username: string; password_hash: string };

export interface Db {
  ready: Promise<void>;
  raw?: Database.Database;
  createUser(user: { id: string; username: string; passwordHash: string }): Promise<void>;
  findUserByUsername(username: string): Promise<UserRow | undefined>;
  insertMessage(message: ChatMessage): Promise<void>;
  getRecentMessages(room: RoomId, limit?: number): Promise<ChatMessage[]>;
  close(): Promise<void>;
}

function createSqliteDb(dbPath: string): Db {
  if (dbPath !== ":memory:") fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const db = new Database(dbPath);
  db.pragma("journal_mode = WAL");
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, username TEXT UNIQUE NOT NULL, password_hash TEXT NOT NULL, created_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS messages (id TEXT PRIMARY KEY, client_msg_id TEXT, user_id TEXT NOT NULL, username TEXT NOT NULL, room TEXT NOT NULL, content TEXT NOT NULL, timestamp TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS idx_messages_room_timestamp ON messages (room, timestamp);
  `);
  return {
    ready: Promise.resolve(), raw: db,
    async createUser(user) {
      db.prepare("INSERT INTO users (id, username, password_hash, created_at) VALUES (?, ?, ?, ?)").run(user.id, user.username, user.passwordHash, new Date().toISOString());
    },
    async findUserByUsername(username) {
      return db.prepare("SELECT * FROM users WHERE username = ?").get(username) as UserRow | undefined;
    },
    async insertMessage(message) {
      db.prepare("INSERT INTO messages (id, client_msg_id, user_id, username, room, content, timestamp) VALUES (?, ?, ?, ?, ?, ?, ?)").run(message.id, message.clientMsgId, message.userId, message.username, message.room, message.content, message.timestamp);
    },
    async getRecentMessages(room, limit = 100) {
      const rows = db.prepare(`SELECT id, client_msg_id as clientMsgId, user_id as userId, username, room, content, timestamp FROM messages WHERE room = ? ORDER BY timestamp DESC LIMIT ?`).all(room, limit) as ChatMessage[];
      return rows.reverse();
    },
    async close() { db.close(); },
  };
}

function createPostgresDb(connectionString: string): Db {
  const pool = new Pool({ connectionString, max: 5, idleTimeoutMillis: 30000 });
  const ready = pool.query(`
    CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, username TEXT UNIQUE NOT NULL, password_hash TEXT NOT NULL, created_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS messages (id TEXT PRIMARY KEY, client_msg_id TEXT, user_id TEXT NOT NULL, username TEXT NOT NULL, room TEXT NOT NULL, content TEXT NOT NULL, timestamp TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS idx_messages_room_timestamp ON messages (room, timestamp);
  `).then(() => undefined);
  return {
    ready,
    async createUser(user) {
      await ready;
      await pool.query("INSERT INTO users (id, username, password_hash, created_at) VALUES ($1, $2, $3, $4)", [user.id, user.username, user.passwordHash, new Date().toISOString()]);
    },
    async findUserByUsername(username) {
      await ready;
      const result = await pool.query<UserRow>("SELECT id, username, password_hash FROM users WHERE username = $1", [username]);
      return result.rows[0];
    },
    async insertMessage(message) {
      await ready;
      await pool.query("INSERT INTO messages (id, client_msg_id, user_id, username, room, content, timestamp) VALUES ($1, $2, $3, $4, $5, $6, $7)", [message.id, message.clientMsgId, message.userId, message.username, message.room, message.content, message.timestamp]);
    },
    async getRecentMessages(room, limit = 100) {
      await ready;
      const result = await pool.query<ChatMessage>('SELECT id, client_msg_id AS "clientMsgId", user_id AS "userId", username, room, content, timestamp FROM messages WHERE room = $1 ORDER BY timestamp DESC LIMIT $2', [room, limit]);
      return result.rows.reverse();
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