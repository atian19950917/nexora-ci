// 工作台登录会话与密码校验。
// 原项目依赖 OpenAI Sites 注入的 ChatGPT 身份头，本部署改为邮箱 + 密码的会话 Cookie。
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { env } from "cloudflare:workers";

const COOKIE_NAME = "nexora_session";
const SESSION_SECONDS = 60 * 60 * 24 * 7;
export const SIGN_IN_PATH = "/login";
// Workers 运行时的 PBKDF2 上限为 100000 轮，超出会直接抛 NotSupportedError。
const PBKDF2_ITERATIONS = 100_000;

export type SessionUser = {
  email: string;
  userId: string;
  displayName: string;
};

type AuthConfig = {
  NEXORA_SESSION_SECRET?: string;
};

const config = env as typeof env & AuthConfig;
const encoder = new TextEncoder();

// workers-types 与 DOM 类型对 BufferSource 的收窄不一致，这里统一转换。
const buffer = (bytes: Uint8Array) => bytes as unknown as BufferSource;

function toBase64Url(bytes: Uint8Array) {
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(text: string) {
  const padded = text.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (text.length % 4)) % 4);
  return Uint8Array.from(atob(padded), char => char.charCodeAt(0));
}

function rawSecret(): Uint8Array {
  const encoded = config.NEXORA_SESSION_SECRET;
  if (!encoded) throw new Error("NEXORA_SESSION_SECRET 未配置");
  let bytes: Uint8Array;
  try {
    bytes = Uint8Array.from(atob(encoded), char => char.charCodeAt(0));
  } catch {
    throw new Error("NEXORA_SESSION_SECRET 格式无效");
  }
  if (bytes.length < 32) throw new Error("NEXORA_SESSION_SECRET 至少需要 32 字节");
  return bytes;
}

async function hmacKey() {
  return crypto.subtle.importKey("raw", buffer(rawSecret()), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
}

export async function createSessionToken(email: string) {
  const expires = Math.floor(Date.now() / 1000) + SESSION_SECONDS;
  const payload = `${toBase64Url(encoder.encode(email))}.${expires}`;
  const signature = new Uint8Array(await crypto.subtle.sign("HMAC", await hmacKey(), buffer(encoder.encode(payload))));
  return `${payload}.${toBase64Url(signature)}`;
}

export async function readSessionToken(token: string | undefined | null): Promise<string | null> {
  if (!token) return null;
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const [encodedEmail, expires, signature] = parts;
  if (!/^\d+$/.test(expires) || Number(expires) * 1000 <= Date.now()) return null;
  const payload = `${encodedEmail}.${expires}`;
  const valid = await crypto.subtle.verify("HMAC", await hmacKey(), buffer(fromBase64Url(signature)), buffer(encoder.encode(payload)));
  if (!valid) return null;
  try {
    const email = new TextDecoder().decode(fromBase64Url(encodedEmail)).trim().toLowerCase();
    return email || null;
  } catch {
    return null;
  }
}

export function sessionCookie(token: string) {
  return `${COOKIE_NAME}=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${SESSION_SECONDS}`;
}

export function clearedCookie() {
  return `${COOKIE_NAME}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;
}

export async function getSessionUser(): Promise<SessionUser | null> {
  let token: string | undefined;
  try {
    token = (await cookies()).get(COOKIE_NAME)?.value;
  } catch {
    return null;
  }
  const email = await readSessionToken(token);
  if (!email) return null;
  return { email, userId: email, displayName: email };
}

export function signInPath(returnTo = "/") {
  const safe = returnTo.startsWith("/") && !returnTo.startsWith("//") ? returnTo : "/";
  return `${SIGN_IN_PATH}?return_to=${encodeURIComponent(safe)}`;
}

export async function requireSessionUser(returnTo = "/"): Promise<SessionUser> {
  const user = await getSessionUser();
  if (user) return user;
  redirect(signInPath(returnTo));
}

async function pbkdf2(password: string, salt: Uint8Array, iterations: number) {
  const base = await crypto.subtle.importKey("raw", buffer(encoder.encode(password)), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: buffer(salt), iterations }, base, 256);
  return new Uint8Array(bits);
}

export async function hashPassword(password: string) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const hash = await pbkdf2(password, salt, PBKDF2_ITERATIONS);
  return { iterations: PBKDF2_ITERATIONS, salt: toBase64Url(salt), hash: toBase64Url(hash) };
}

export async function verifyPassword(
  password: string,
  record: { iterations: number; salt: string; hash: string },
) {
  if (!record?.hash || !record?.salt || record.iterations !== PBKDF2_ITERATIONS) return false;
  const expected = fromBase64Url(record.hash);
  const actual = await pbkdf2(password, fromBase64Url(record.salt), record.iterations);
  if (expected.length !== actual.length) return false;
  let difference = 0;
  for (let index = 0; index < expected.length; index += 1) difference |= expected[index] ^ actual[index];
  return difference === 0;
}

// 同一 isolate 内的简易登录节流，缓解在线爆破。
const attempts = new Map<string, { count: number; resetAt: number }>();

export function throttled(key: string, limit = 8, windowMs = 10 * 60 * 1000) {
  const now = Date.now();
  const entry = attempts.get(key);
  if (!entry || entry.resetAt <= now) {
    attempts.set(key, { count: 1, resetAt: now + windowMs });
    return false;
  }
  entry.count += 1;
  return entry.count > limit;
}

export function resetThrottle(key: string) {
  attempts.delete(key);
}
