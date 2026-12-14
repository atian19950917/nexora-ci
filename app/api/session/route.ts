import { env } from 'cloudflare:workers';
import {
  clearedCookie,
  createSessionToken,
  resetThrottle,
  sessionCookie,
  throttled,
  verifyPassword,
} from '../../auth';

export const dynamic = 'force-dynamic';

const headers = { 'Cache-Control': 'private, no-store' };

type Body = { email?: unknown; password?: unknown };

// 邮箱不存在时用于对齐耗时的占位记录。
const dummy = {
  iterations: 100_000,
  salt: 'AAAAAAAAAAAAAAAAAAAAAA',
  hash: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
};

function bad(error: string, status: number) {
  return Response.json({ error }, { status, headers });
}

export async function POST(request: Request) {
  const origin = request.headers.get('origin');
  if (origin && origin !== new URL(request.url).origin) return bad('请求来源无效', 403);
  if (!request.headers.get('content-type')?.startsWith('application/json')) return bad('请求格式无效', 415);

  let body: Body;
  try {
    body = await request.json();
  } catch {
    return bad('请求格式无效', 400);
  }
  if (!body || typeof body.email !== 'string' || typeof body.password !== 'string') return bad('请输入邮箱和密码', 400);
  const email = body.email.trim().toLowerCase();
  const password = body.password;
  if (!email || email.length > 254 || !password || password.length > 200) return bad('请输入邮箱和密码', 400);

  if (throttled(`login:${email}`)) return bad('尝试次数过多，请稍后再试', 429);

  const db = env.DB;
  if (!db) return bad('工作台尚未完成配置', 503);

  let row: { iterations: number; salt: string; hash: string } | null = null;
  try {
    row = await db
      .prepare('SELECT iterations, salt, hash FROM staff_auth WHERE email = ?')
      .bind(email)
      .first<{ iterations: number; salt: string; hash: string }>();
  } catch {
    return bad('登录表尚未建立，请先执行数据库迁移', 503);
  }

  if (!row) {
    await verifyPassword(password, dummy);
    return bad('邮箱或密码不正确', 401);
  }
  if (!(await verifyPassword(password, row))) return bad('邮箱或密码不正确', 401);

  resetThrottle(`login:${email}`);
  const token = await createSessionToken(email);
  return Response.json({ ok: true }, { headers: { ...headers, 'Set-Cookie': sessionCookie(token) } });
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  if (url.searchParams.has('logout')) {
    return new Response(null, {
      status: 303,
      headers: { ...headers, Location: '/login', 'Set-Cookie': clearedCookie() },
    });
  }
  return Response.json({ ok: true }, { headers });
}

export async function DELETE() {
  return new Response(null, { status: 204, headers: { ...headers, 'Set-Cookie': clearedCookie() } });
}
