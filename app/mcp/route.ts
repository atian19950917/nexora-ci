import { env } from 'cloudflare:workers';
import { getChatGPTUser } from '../chatgpt-auth';
import { isAdminEmail } from '../workbench-admin';

const tool = {
  name: 'replace_staff_login_email',
  description: 'Replace one existing Nexora CI staff login email after an explicit instruction from an authenticated workbench administrator. Preserves the staff member’s permissions and customer assignments. Requires the expected old email. Does not send an invitation.',
  inputSchema: {
    type: 'object',
    properties: {
      staff_name: { type: 'string' },
      old_email: { type: 'string' },
      new_email: { type: 'string' },
    },
    required: ['staff_name', 'old_email', 'new_email'],
    additionalProperties: false,
  },
};

const addTool = {
  name: 'activate_staff_login',
  description: 'Create and authorize a new Nexora CI staff member, or bind an unconfigured staff slot, with standard staff permissions. A workbench administrator must explicitly authorize the name and email. Does not replace an active binding or send an invitation.',
  inputSchema: {
    type: 'object',
    properties: { staff_name: { type: 'string' }, email: { type: 'string' } },
    required: ['staff_name', 'email'],
    additionalProperties: false,
  },
};

type Rpc = { id?: string | number | null; method?: string; params?: { name?: string; arguments?: Record<string, unknown> } };

function result(message: string, isError = false) {
  return { content: [{ type: 'text', text: message }], isError };
}

async function replaceEmail(args: Record<string, unknown>) {
  const user = await getChatGPTUser();
  const actor = user?.email.trim().toLowerCase() || '';
  if (!isAdminEmail(actor)) return result('此操作仅限已登录的 Nexora CI 总管理账号。', true);
  const db = env.DB;
  if (!db) return result('数据库尚未配置。', true);

  const name = typeof args.staff_name === 'string' ? args.staff_name.trim() : '';
  const oldEmail = typeof args.old_email === 'string' ? args.old_email.trim().toLowerCase() : '';
  const newEmail = typeof args.new_email === 'string' ? args.new_email.trim().toLowerCase() : '';
  if (!name || name.length > 80 || !oldEmail || newEmail.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(newEmail)) {
    return result('请提供负责人姓名、原登录邮箱和有效的新登录邮箱。', true);
  }
  if (isAdminEmail(oldEmail) || isAdminEmail(newEmail)) return result('此入口只更换员工邮箱。管理员邮箱请通过原管理流程处理。', true);

  try {
    const row = await db.prepare('SELECT email FROM staff WHERE name = ?').bind(name).first<{ email: string | null }>();
    if (row?.email === newEmail) return result(name + '的登录邮箱已是 ' + newEmail + '。');
    if (row?.email !== oldEmail) return result('负责人或原邮箱与当前记录不符，请核实。', true);
    const [write] = await db.batch([
      db.prepare('UPDATE staff SET email = ? WHERE name = ? AND email = ?').bind(newEmail, name, oldEmail),
      db.prepare('INSERT INTO history (id, actor, date, action) SELECT ?, ?, ?, ? WHERE changes() = 1')
        .bind(crypto.randomUUID(), actor, new Date().toISOString(), '更换员工登录邮箱 · ' + name),
    ]);
    return write.meta.changes === 1
      ? result('已将' + name + '的登录邮箱更新为 ' + newEmail + '。')
      : result('记录已发生变化，请核实后重试。', true);
  } catch {
    return result('邮箱未保存。请确认新邮箱没有被其他负责人使用。', true);
  }
}

async function activateStaff(args: Record<string, unknown>) {
  const user = await getChatGPTUser();
  const actor = user?.email.trim().toLowerCase() || '';
  if (!isAdminEmail(actor)) return result('此操作仅限已登录的总管理账号。', true);
  const db = env.DB;
  if (!db) return result('数据库尚未配置。', true);

  const name = typeof args.staff_name === 'string' ? args.staff_name.trim() : '';
  const email = typeof args.email === 'string' ? args.email.trim().toLowerCase() : '';
  if (!name || name.length > 80 || ['总管理', '未分配', '工作台'].includes(name) || !/^[\p{L}\p{M}\p{N} ·._-]+$/u.test(name) || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || isAdminEmail(email)) {
    return result('负责人姓名或登录邮箱无效。', true);
  }
  const permissions = JSON.stringify(['客户档案','交易看板','积分权益','待办事项']);
  try {
    const [write] = await db.batch([
      db.prepare('INSERT INTO staff (name, email, permissions) VALUES (?, ?, ?) ON CONFLICT(name) DO UPDATE SET email = excluded.email WHERE staff.email IS NULL')
        .bind(name, email, permissions),
      db.prepare('INSERT INTO history (id, actor, date, action) SELECT ?, ?, ?, ? WHERE changes() = 1')
        .bind(crypto.randomUUID(), actor, new Date().toISOString(), '开通员工登录 · ' + name),
    ]);
    if (write.meta.changes === 1) return result('已开通' + name + '的登录邮箱 ' + email + '。');
    const row = await db.prepare('SELECT email FROM staff WHERE name = ?').bind(name).first<{ email: string }>();
    return row?.email === email ? result(name + '已绑定该邮箱。') : result('该负责人已有登录邮箱。', true);
  } catch {
    return result('邮箱未保存，请检查是否已被使用。', true);
  }
}

export async function POST(request: Request) {
  let rpc: Rpc;
  try {
    rpc = await request.json();
    if (!rpc || typeof rpc !== 'object' || Array.isArray(rpc)) throw new Error();
  } catch {
    return Response.json({ jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid request' } });
  }
  const response = (payload: unknown) => Response.json({ jsonrpc: '2.0', id: rpc.id ?? null, result: payload }, {
    headers: { 'Cache-Control': 'private, no-store' },
  });
  switch (rpc.method) {
    case 'server/discover':
      return response({ supportedVersions: ['2026-07-28'], capabilities: { tools: {} } });
    case 'tools/list':
      return response({ tools: [tool, addTool] });
    case 'tools/call':
      if (rpc.params?.name === addTool.name) return response(await activateStaff(rpc.params.arguments || {}));
      return response(rpc.params?.name === tool.name
        ? await replaceEmail(rpc.params.arguments || {})
        : result('未知操作。', true));
    default:
      return Response.json({ jsonrpc: '2.0', id: rpc.id ?? null, error: { code: -32601, message: 'Method not found' } });
  }
}
