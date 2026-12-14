// 为指定邮箱生成初始登录密码：输出 SQL 与一份明文清单。
// 用法: node scripts/make-passwords.mjs 邮箱1 邮箱2 ... [--out ../deploy]
// 与 app/auth.ts 中的 PBKDF2 参数保持一致（SHA-256 / 210000 轮 / 16 字节盐）。
import { webcrypto as crypto } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const ITERATIONS = 100_000;
const ALPHABET = 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';

const args = process.argv.slice(2);
const outIndex = args.indexOf('--out');
const outDir = resolve(outIndex > -1 ? args[outIndex + 1] : '../deploy');
const emails = args.filter((arg, index) => !arg.startsWith('--') && index !== outIndex + 1).map(e => e.trim().toLowerCase());

if (!emails.length) {
  console.error('请提供至少一个邮箱');
  process.exit(1);
}

const base64url = bytes => Buffer.from(bytes).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

function randomPassword(length = 14) {
  const bytes = crypto.getRandomValues(new Uint8Array(length));
  return Array.from(bytes, byte => ALPHABET[byte % ALPHABET.length]).join('');
}

async function hash(password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: ITERATIONS }, base, 256);
  return { salt: base64url(salt), hash: base64url(new Uint8Array(bits)) };
}

const rows = [];
const stamp = new Date().toISOString().slice(0, 10);
for (const email of emails) {
  const password = randomPassword();
  const { salt, hash: value } = await hash(password);
  rows.push({ email, password, salt, hash: value });
}

const sql = rows
  .map(row => `INSERT INTO staff_auth (email, iterations, salt, hash, updated_at) VALUES ('${row.email}', ${ITERATIONS}, '${row.salt}', '${row.hash}', '${new Date().toISOString()}') ON CONFLICT(email) DO UPDATE SET iterations = excluded.iterations, salt = excluded.salt, hash = excluded.hash, updated_at = excluded.updated_at;`)
  .join('\n') + '\n';

const markdown = [
  `# Nexora CI 初始登录密码（${stamp}）`,
  '',
  '首次登录后请在「权限管理 → 我的登录密码」里改成自己的密码，并删除本文件。',
  '',
  '| 登录邮箱 | 初始密码 |',
  '| --- | --- |',
  ...rows.map(row => `| ${row.email} | \`${row.password}\` |`),
  '',
].join('\n');

mkdirSync(outDir, { recursive: true });
writeFileSync(resolve(outDir, 'staff-passwords.sql'), sql);
writeFileSync(resolve(outDir, `staff-passwords-${stamp}.md`), markdown);
console.log(`已生成 ${rows.length} 条密码`);
for (const row of rows) console.log(`${row.email}  ${row.password}`);
