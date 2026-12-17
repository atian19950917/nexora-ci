// Identical on both servers. Never import from a client component.
const encoder = new TextEncoder();
const hex = (data: ArrayBuffer) => Array.from(new Uint8Array(data), b => b.toString(16).padStart(2,'0')).join('');
export const endpoint = 'https://sahamia.com/api/shared';
export type Operation = 'read' | 'write' | 'backup' | 'mcp';
export function usable(key?: string): key is string {
  return !!key && /^[a-f0-9]{64}$/.test(key);
}
async function keyFor(secret: string) {
  if (!usable(secret)) throw new Error('Missing bridge key');
  return crypto.subtle.importKey('raw',encoder.encode(secret),{name:'HMAC',hash:'SHA-256'},false,['sign','verify']);
}
const message = (body: string) => encoder.encode('workbench-v1 POST '+endpoint+'\n'+body);
export async function sign(secret: string, body: string) {
  return hex(await crypto.subtle.sign('HMAC', await keyFor(secret), message(body)));
}
export async function authenticate(secret: string, body: string, signature: string, now: number) {
  if (!usable(secret) || !/^[a-f0-9]{64}$/.test(signature)) return null;
  const bytes = Uint8Array.from(signature.match(/../g)!, pair => parseInt(pair,16));
  if (!await crypto.subtle.verify('HMAC',await keyFor(secret),bytes,message(body))) return null;
  const data = JSON.parse(body);
  if (!data || !Number.isSafeInteger(data.time) || Math.abs(now-data.time)>60000 ||
      typeof data.nonce !== 'string' || !/^[a-f0-9-]{36}$/.test(data.nonce) ||
      typeof data.email !== 'string' || !/^[^\s@]+@[^\s@]+$/.test(data.email) ||
      !['read','write','backup','mcp'].includes(data.op) || typeof data.body !== 'string') return null;
  return data as {email:string; op:Operation; time:number; nonce:string; body:string};
}
