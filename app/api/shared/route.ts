import { env } from 'cloudflare:workers';
import { authenticate, usable, endpoint } from '../../../lib/bridge';
import { readWorkbench, writeWorkbench } from '../../workbench-service';
import { exportBackup } from '../../backup-service';
import { runTool } from '../../tool-service';

export const dynamic = 'force-dynamic';
const fail = (status:number) => Response.json({error:'共享数据请求失败，请核对连接或刷新后重试'}, {
  status, headers:{'Cache-Control':'no-store'}
});
export async function POST(request:Request) {
  const secret = (env as typeof env & { WORKBENCH_BRIDGE_KEY?: string }).WORKBENCH_BRIDGE_KEY;
  if (!usable(secret)) return fail(503);
  if (request.url !== endpoint || request.headers.has('cookie') ||
      request.headers.get('content-type') !== 'application/json') return fail(403);
  const signature = request.headers.get('x-workbench-signature') || '';
  if (!signature) return fail(401);
  try {
    const raw = await request.text();
    if (raw.length>5000000) return fail(413);
    const now = Date.now();
    const data = await authenticate(secret,raw,signature,now);
    if (!data) return fail(401);
    const db = env.DB;
    if (!db) return fail(503);
    const [, , ,receipt] = await db.batch([
      db.prepare('CREATE TABLE IF NOT EXISTS workbench_nonces (nonce TEXT PRIMARY KEY NOT NULL, expires INTEGER NOT NULL)'),
      db.prepare('CREATE INDEX IF NOT EXISTS workbench_expiry ON workbench_nonces(expires)'),
      db.prepare('DELETE FROM workbench_nonces WHERE expires < ?').bind(now),
      db.prepare('INSERT OR IGNORE INTO workbench_nonces(nonce,expires) VALUES (?,?)').bind(data.nonce,now+130000)
    ]);
    if (receipt.meta.changes!==1) return fail(409);
    const user = {email:data.email.trim().toLowerCase()};
    if (data.op==='read') return await readWorkbench(user);
    if (data.op==='backup') return await exportBackup(user);
    const internal = new Request(endpoint,{method:'POST',headers:{
      origin:new URL(endpoint).origin,'content-type':'application/json'
    }, body:data.body});
    if (data.op==='mcp') return await runTool(internal,user);
    if (!['profile','points','trash','restore','staff','viewCardPhone'].includes(JSON.parse(data.body)?.action)) return fail(403);
    return await writeWorkbench(internal,user,'gpt');
  } catch { return fail(503); }
}
