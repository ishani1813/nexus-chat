import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { v4 as uuidv4 } from "uuid";
import type { Db } from "./db";
import type { AuthUser } from "./types";

const JWT_SECRET = process.env.JWT_SECRET || "dev-secret-change-in-production";
if (process.env.NODE_ENV === "production" && (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32)) {
  throw new Error("JWT_SECRET must be configured with at least 32 characters in production");
}
const JWT_EXPIRY = "24h";
const SALT_ROUNDS = 10;
const USERNAME_RE = /^[a-zA-Z0-9_]{3,20}$/;
const MIN_PASSWORD_LENGTH = 8;
const MAX_PASSWORD_BYTES = 72;

export class AuthError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AuthError";
  }
}

function validateCredentials(username: unknown, password: unknown): { username: string; password: string } {
  if (typeof username !== "string" || !USERNAME_RE.test(username)) {
    throw new AuthError("Username must be 3-20 characters: letters, numbers, underscore only");
  }
  if (
    typeof password !== "string" ||
    password.length < MIN_PASSWORD_LENGTH ||
    Buffer.byteLength(password, "utf8") > MAX_PASSWORD_BYTES
  ) {
    throw new AuthError("Password must be at least 8 characters and no more than 72 UTF-8 bytes");
  }
  return { username, password };
}

export async function register(
  db: Db,
  username: unknown,
  password: unknown
): Promise<{ user: AuthUser; token: string }> {
  const credentials = validateCredentials(username, password);
  if (await db.findUserByUsername(credentials.username)) {
    throw new AuthError("Username already taken");
  }

  const id = uuidv4();
  const passwordHash = await bcrypt.hash(credentials.password, SALT_ROUNDS);
  try {
    await db.createUser({ id, username: credentials.username, passwordHash });
  } catch (err) {
    if ((err as { code?: string }).code === "23505") throw new AuthError("Username already taken");
    throw err;
  }

  const user: AuthUser = { id, username: credentials.username };
  return { user, token: signToken(user) };
}

export async function login(
  db: Db,
  username: unknown,
  password: unknown
): Promise<{ user: AuthUser; token: string }> {
  const credentials = validateCredentials(username, password);
  const row = await db.findUserByUsername(credentials.username);
  if (!row) throw new AuthError("Invalid username or password");

  const valid = await bcrypt.compare(credentials.password, row.password_hash);
  if (!valid) throw new AuthError("Invalid username or password");

  const user: AuthUser = { id: row.id, username: row.username };
  return { user, token: signToken(user) };
}

export function signToken(user: AuthUser): string {
  return jwt.sign(user, JWT_SECRET, { expiresIn: JWT_EXPIRY });
}

export function verifyToken(token: string): AuthUser | null {
  try {
    const decoded = jwt.verify(token, JWT_SECRET) as AuthUser;
    if (typeof decoded.id !== "string" || typeof decoded.username !== "string") return null;
    return { id: decoded.id, username: decoded.username };
  } catch {
    return null;
  }
}
