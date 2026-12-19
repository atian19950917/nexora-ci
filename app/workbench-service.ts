import { fundSchedule } from '../public/brvm-calendar.mjs';
import { env } from 'cloudflare:workers';
import { hashPassword } from './auth';
import { isAdminEmail } from './workbench-admin';

type Identity = {email:string} | null;

const employees = ['大象', '江五', '李豪', '四海', '夏标', '青山', '阿裕', '银山'];
const codes = {"青山":"0068608","阿裕":"3682816","四海":"9269120","夏标":"9931008","大象":"1073408","江五":"5339648","李豪":"1820928"};
const modules = ['客户档案', '交易看板', '积分权益', '历史变更', '信息一致性', '风险与合规检查'];
const currencies = ['XOF', 'EUR', 'USD'];
const defaults = [...modules.slice(0, 3), '待办事项'];
const all = [...modules, '待办事项'];

async function knownEmployee(db: D1Database, name: string) {
  return employees.includes(name) || Boolean(await db.prepare('SELECT 1 FROM staff WHERE name = ?').bind(name).first());
}
const admin = '总管理';
const day = () => new Date().toISOString().slice(0, 10);
const config = env as typeof env & {
  NEXORA_ADMIN_EMAIL?: string;
  NEXORA_SECOND_ADMIN_EMAIL?: string;
  NEXORA_THIRD_ADMIN_EMAIL?: string;
  NEXORA_CARD_KEY?: string;
};

type Data = Record<string, any>;
type Client = { key: string; owner: string; customer_id: string; version: number; profile: string; deleted_at: string | null };
type Staff = { name: string; email: string | null; permissions: string };

class RequestError extends Error {
  constructor(message: string, readonly status = 400) { super(message); }
}

function response(data: unknown, status = 200) {
  return Response.json(data, { status, headers: { 'Cache-Control': 'private, no-store' } });
}

function value(input: unknown, max = 300) {
  if (input == null) return '';
  if (typeof input !== 'string' || input.length > max) throw new RequestError('字段格式或长度无效');
  return input.trim();
}

function integer(input: unknown, max: number) {
  if (input === '' || input == null || !Number.isInteger(Number(input)) || Number(input) < 0 || Number(input) > max) {
    throw new RequestError('请输入有效整数');
  }
  return Number(input);
}

function objects(input: unknown, max: number): Data[] {
  if (!Array.isArray(input) || input.length > max || input.some(row => !row || typeof row !== 'object' || Array.isArray(row))) {
    throw new RequestError('记录格式或数量无效');
  }
  return input;
}

function date(input: unknown) {
  const s = value(input, 10);
  const d = new Date(s);
  if (!/^\d{4}-\d\d-\d\d$/.test(s) || !Number.isFinite(+d) || d.toISOString().slice(0, 10) !== s) {
    throw new RequestError('日期无效');
  }
  return s;
}

async function encryptCard(number: string, scope: string) {
  const encoded = config.NEXORA_CARD_KEY;
  if (!encoded) throw new RequestError('银行卡加密尚未配置', 503);
  const bytes = Uint8Array.from(atob(encoded), char => char.charCodeAt(0));
  if (bytes.length !== 32) throw new RequestError('银行卡加密尚未配置', 503);
  const key = await crypto.subtle.importKey('raw', bytes, 'AES-GCM', false, ['encrypt']);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const codec = new TextEncoder();
  const encrypted = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: codec.encode(scope) }, key, codec.encode(number),
  );
  const ciphertextBytes = new Uint8Array(encrypted);
  let binary = '';
  for (let start = 0; start < ciphertextBytes.length; start += 8192) {
    binary += String.fromCharCode(...ciphertextBytes.subarray(start, start + 8192));
  }
  return { iv: btoa(String.fromCharCode(...iv)), ciphertext: btoa(binary) };
}

function withRecordKeys(rows: Data[]): Data[] {
  return rows.map((record, index) => ({ ...record, recordKey: record.recordKey || 'legacy-' + index }));
}

function publicProfile(row: Client) {
  const profile = JSON.parse(row.profile);
  profile.cards = profile.cards.map(({ id, bank, holder, last }: Data) => ({ id, bank, holder, last }));
  profile.records = withRecordKeys(profile.records || []);
  profile.extra = Object.fromEntries(Object.entries(profile.extra || {}).map(([section, lines]) => [section, withRecordKeys(lines as Data[])]));
  return { ...profile, key: row.key, id: row.customer_id, owner: row.owner, version: row.version };
}

async function session(user:Identity) {
  if (!user) throw new RequestError('请先登录', 401);
  const db = env.DB;
  if (!db || !config.NEXORA_ADMIN_EMAIL) throw new RequestError('工作台尚未完成配置', 503);
  const email = user.email;
  const row = await db.prepare('SELECT * FROM staff WHERE email = ?').bind(email).first<Staff>();
  if (isAdminEmail(email)) return { db, email, name: admin, staffName: row?.name ?? null, access: all };
  if (!row) throw new RequestError('此邮箱尚未获得工作台访问权限', 403);
  return { db, email, name: row.name, staffName: row.name, access: JSON.parse(row.permissions) as string[] };
}

function failure(error: unknown) {
  if (error instanceof RequestError) return response({ error: error.message }, error.status);
  if (error instanceof Error && /UNIQUE constraint failed/i.test(error.message)) return response({ error: '客户 ID 或邮箱已存在' }, 409);
  return response({ error: '保存或读取失败，请重试' }, 500);
}

export async function readWorkbench(user:Identity) {
  try {
    const { db, email, name, staffName, access } = await session(user);
    const isAdmin = name === admin;
    const list = isAdmin
      ? db.prepare('SELECT * FROM clients WHERE deleted_at IS NULL ORDER BY rowid DESC')
      : db.prepare('SELECT * FROM clients WHERE owner = ? AND deleted_at IS NULL ORDER BY rowid DESC').bind(name);
    const logs = isAdmin
      ? db.prepare('SELECT date, actor AS role, action AS text FROM history ORDER BY rowid DESC LIMIT 500')
      : db.prepare('SELECT date, actor AS role, action AS text FROM history WHERE actor = ? ORDER BY rowid DESC LIMIT 500').bind(name);
    const rows = access.some(module => module !== '历史变更') ? (await list.all<Client>()).results.map(publicProfile) : [];
    const clients = rows.map(profile => {
      if (isAdmin || access.includes('客户档案')) return profile;
      const view: Data = { key: profile.key, name: profile.name, owner: profile.owner, id: profile.id, version: profile.version, updatedAt: profile.updatedAt };
      if (access.includes('积分权益')) for (const key of ['invites', 'invited', 'fee', 'usd', 'points', 'signs', 'signPoints']) view[key] = profile[key];
      if (access.includes('交易看板') || access.includes('待办事项')) view.records = profile.records;
      if (access.includes('交易看板')) {
        view.phone = profile.phone;
        view.date = profile.date;
        view.note = profile.note;
        view.extra = profile.extra;
      }
      if (access.includes('风险与合规检查') || access.includes('交易看板')) {
        view.stages = profile.stages;
        view.cards = profile.cards.map(() => ({}));
        view.binding = profile.binding;
      }
      return view;
    });
    const staff = isAdmin ? (await db.prepare('SELECT * FROM staff').all<Staff>()).results : [];
    const passwords = isAdmin ? new Set((await db.prepare('SELECT email FROM staff_auth').all<{ email: string }>()).results.map(row => row.email)) : new Set<string>();
    const trash = access.includes('客户档案') ? (await (isAdmin
      ? db.prepare('SELECT key, customer_id, owner, version, deleted_at, json_extract(profile, ?) AS name FROM clients WHERE deleted_at IS NOT NULL ORDER BY deleted_at DESC').bind('$.name')
      : db.prepare('SELECT key, customer_id, owner, version, deleted_at, json_extract(profile, ?) AS name FROM clients WHERE deleted_at IS NOT NULL AND owner = ? ORDER BY deleted_at DESC').bind('$.name', name)).all()).results : [];
    return response({
      role: name, staffName, email, access, clients, trash,
      invitationCodes: Object.fromEntries(Object.entries(codes).filter(([owner])=>isAdmin || owner===name)),
      selfHasPassword: passwords.has(email) || !isAdmin,
      logs: access.includes('历史变更') ? (await logs.all()).results : [],
      staff: isAdmin ? [...new Set([...employees, ...staff.map(row => row.name)])].map(employee => {
        const row = staff.find(person => person.name === employee);
        const staffEmail = (row?.email ?? '').toLowerCase();
        return {
          revision: row ? JSON.stringify([row.email,row.permissions]) : null,
          name: employee, email: row?.email ?? '',
          permissions: row ? JSON.parse(row.permissions) : defaults,
          hasPassword: Boolean(staffEmail) && passwords.has(staffEmail),
        };
      }) : [],
    });
  } catch (error) { return failure(error); }
}

function cardRecords(input: unknown, previous: Data[], clientKey: string) {
  return Promise.all(objects(input, 30).map(async draft => {
    const bank = value(draft.bank);
    const holder = value(draft.holder);
    const inputNumber = value(draft.number, Infinity);
    const number = inputNumber.replace(/[ -]/g, '');
    if (inputNumber && !/^(?:\+225)?\d+$/.test(number)) {
      throw new RequestError('请输入数字卡号或 +225 开头的手机号码');
    }
    const existing = previous.find(card => card.id === draft.id);
    const id = existing?.id ?? crypto.randomUUID();
    const last = value(draft.last, 4) || existing?.last;
    if (!bank || !holder || (!number && !existing)) {
      throw new RequestError('请填写银行名称、持卡人姓名及卡号或手机号码');
    }
    if (!number) {
      if (existing?.ciphertext && last !== existing.last) {
        throw new RequestError('变更末四位时，请同时填写新的卡号或手机号码');
      }
      return { ...existing, id, bank, holder, last };
    }
    const suffix = number.replace(/^\+225/, '').length <= 4 ? '****' : number.slice(-4);
    return { id, bank, holder, last: suffix, ...(await encryptCard(number, clientKey + ':' + id)) };
  }));
}

const extraNames = ['AI交易参与记录', '基金参与记录', 'IPO 申购记录', 'FPO 申购记录', '贷款台账'];
const extraFields = ['产品名称或代码','货币','参与金额','参与日期','参与及完成状态','获配数量','每股或每手价格','认缴截止','备注','预订状态','配额单位','上市或基金成立时间','认缴差额','基金期限（天）','贷款金额','贷款日期','还款日期'];

async function profileData(draft: Data, previous: Data, key: string) {
  const name = value(draft.name);
  if (!name) throw new RequestError('请填写客户名称');
  const priorRecords = withRecordKeys(previous.records || []);
  const records = objects(draft.records, 500).map(row => {
    const prior = priorRecords.find(record => record.recordKey === row.recordKey);
    const currency = row.currency;
    const amount = value(String(row.amount ?? ''), 20);
    const scale = currency === 'XOF' ? 1 : 100;
    if (!currencies.includes(currency) || !['入金', '出金'].includes(row.type) ||
      !/^\d{1,12}(\.\d{1,2})?$/.test(amount) || Number(amount) <= 0 ||
      (scale === 1 && amount.includes('.'))) throw new RequestError('请填写有效的币种、流水类型和金额');
    const kind = row.kind || (row.type === '出金' ? '提款' : '未分类入金');
    if (!(row.type === '出金' ? ['提款'] : ['首充', '续充', '未分类入金']).includes(kind)) {
      throw new RequestError('流水分类无效');
    }
    return { type: row.type, kind, currency, amount: Number(amount), recordKey: prior?.recordKey || crypto.randomUUID(), date: row.date ? date(row.date) : prior?.date || day(), note: prior?.note || '' };
  });
  const extra = Object.fromEntries(extraNames.map(section => {
    const priorLines = withRecordKeys(previous.extra?.[section] || []);
    const rows = objects(draft.extra?.[section] ?? [], 200).map(row => {
      const prior = priorLines.find(record => record.recordKey === row.recordKey);
      const data = Object.fromEntries(extraFields.map(field => [field, value(row[field])]));
      data['备注'] = prior?.['备注'] || '';
      if (section === 'IPO 申购记录' || section === 'FPO 申购记录') {
        for (const field of ['预订状态', '获配数量', '配额单位', '每股或每手价格']) {
          data[field] = prior?.[field] || '';
        }
        const quantity = value(row['获配股数'] ?? (prior?.['配额单位'] !== '手' ? prior?.['获配数量'] : ''));
        const price = value(row['每股价格'] ?? (prior?.['配额单位'] !== '手' ? prior?.['每股或每手价格'] : ''));
        if ((quantity && !/^\d{1,12}$/.test(quantity)) || (price && !/^\d{1,12}(\.\d{1,6})?$/.test(price))) {
          throw new RequestError('请填写有效的获配股数和每股价格');
        }
        data['获配股数'] = quantity;
        data['每股价格'] = price;
        data['参与日期'] = row['参与日期'] ? date(row['参与日期']) : prior ? prior['参与日期'] || '' : day();
      }
      if (section === '贷款台账') {
        data['贷款金额'] ||= value(row['参与金额']);
        data['贷款日期'] = row['贷款日期'] ? date(row['贷款日期']) : prior?.['贷款日期'] || prior?.['参与日期'] || day();
        if (data['还款日期']) date(data['还款日期']);
      } else if (section === 'AI交易参与记录' || section === '基金参与记录') {
        data['参与日期'] = row['参与日期'] ? date(row['参与日期']) : prior?.['参与日期'] || day();
        if (section === '基金参与记录') {
          const term = data['基金期限（天）'];
          if (term && (!/^\d+$/.test(term) || !Number.isSafeInteger(Number(term)) || Number(term) < 1)) {
            throw new RequestError('基金期限请输入正整数交易日');
          }
          data['基金结束日期'] = fundSchedule(data['参与日期'], term, day()).end;
        }
      }
      return { ...data, recordKey: prior?.recordKey || crypto.randomUUID() };
    });
    return [section, rows];
  }));
  return {
    ...previous, binding: undefined, name, business: value(draft.business), phone: value(draft.phone, 80),
    email: value(draft.email), date: date(draft.date), level: value(draft.level, 50),
    credit: integer(draft.credit, 100), note: value(draft.note, 1500),
    communication: value(draft.communication, 3000),
    stages: [0, 1, 2].map(index => draft.stages?.[index] === true),
    cards: await cardRecords(draft.cards, previous.cards ?? [], key), records, extra,
  };
}

function points(profile: Data, operation: unknown, rawAmount: unknown) {
  const amount = operation === 'activate' ? 0 : integer(rawAmount, 100000);
  switch (operation) {
    case 'activate':
      if (profile.invites >= 3 || profile.invites >= profile.invited) throw new RequestError('没有可激活的受邀好友');
      profile.points += [1000, 800, 700][profile.invites++];
      break;
    case 'invite':
      if (amount <= profile.invited || amount > 3) throw new RequestError('已邀请好友人数最多为 3 人');
      profile.invited = amount;
      break;
    case 'sign':
      if (profile.signs.filter((signed: string) => signed === day()).length >= 3) throw new RequestError('今日已达到 3 次签到');
      profile.signs.push(day());
      profile.points += amount;
      profile.signPoints += amount;
      break;
    case 'discount':
      if (!amount || amount * 100 > profile.points || profile.fee - amount < 5) throw new RequestError('抵扣金额无效，手续费最低为 5%');
      profile.points -= amount * 100;
      profile.fee -= amount;
      break;
    case 'redeem':
      if (!amount || profile.fee !== 5 || amount * 100 > profile.points) throw new RequestError('手续费达到 5% 且积分充足后才可兑换');
      profile.points -= amount * 100;
      profile.usd += amount * 10;
      break;
    default: throw new RequestError('积分操作无效');
  }
}

// Only the authenticated bridge may select GPT priority. Never trust a body flag.
function mergeDraft(base: Data, draft: Data, current: Data, preferDraft: boolean) {
  const equal = (a: unknown,b: unknown) => JSON.stringify(a) === JSON.stringify(b);
  const choose = (before: any, proposed: any, stored: any) =>
    equal(before,proposed) ? stored : preferDraft || equal(before,stored) ? proposed : stored;
  const merged: Data = {...current};
  for (const field of ['id','owner','business','name','phone','email','date','level','credit','communication','note','cards']) {
    merged[field] = choose(base[field],draft[field],current[field]);
  }
  merged.stages = current.stages.map((flag:boolean,i:number) => choose(base.stages?.[i],draft.stages?.[i],flag));
  const mergeRows = (original:Data[], edited:Data[], latest:Data[]) => {
    const prior = new Map(original.map(row=>[row.recordKey,row]));
    const now = new Map(latest.map(row=>[row.recordKey,row]));
    const changes = new Map(edited.filter(row=>row.recordKey).map(row=>[row.recordKey,row]));
    const rows:Data[] = [];
    for (const key of new Set([...now.keys(), ...prior.keys()])) {
      const old = prior.get(key), next = changes.get(key), saved = now.get(key);
      if (!old) { if (saved) rows.push(saved); continue; }
      if (!next || !saved) {
        const selected = choose(old,next,saved);
        if (selected) rows.push(selected);
        continue;
      }
      const result:Data = {...saved};
      for (const field of Object.keys(next)) result[field] = choose(old[field],next[field],saved[field]);
      rows.push(result);
    }
    return rows.concat(edited.filter(row=>!row.recordKey));
  };
  merged.records = mergeRows(base.records || [], draft.records || [], current.records || []);
  merged.extra = Object.fromEntries(extraNames.map(section=>[section,mergeRows(
    base.extra?.[section] || [],draft.extra?.[section] || [],current.extra?.[section] || [])]));
  return merged;
}

export async function writeWorkbench(request: Request,user:Identity,source:'web'|'gpt'='web') {
  try {
    const { db, email, name, staffName, access } = await session(user);
    if (request.headers.get('origin') !== new URL(request.url).origin || !request.headers.get('content-type')?.startsWith('application/json')) {
      throw new RequestError('请求来源无效', 403);
    }
    let body: Data;
    try {
      const raw = await request.text();
      if (raw.length > 2_000_000) throw new RequestError('记录过大', 413);
      body = JSON.parse(raw);
      if (!body || typeof body !== 'object') throw new RequestError('请求格式无效');
    } catch (error) {
      if (error instanceof RequestError) throw error;
      throw new RequestError('请求格式无效');
    }
    if (body.action === 'viewCardPhone') {
      if (!access.includes('客户档案')) throw new RequestError('无权查看',403);
      const row = await db.prepare('SELECT * FROM clients WHERE key = ? AND deleted_at IS NULL')
        .bind(value(body.key,80)).first<Client>();
      if (!row || (name !== admin && row.owner !== name)) throw new RequestError('客户不存在',404);
      const card = JSON.parse(row.profile).cards?.find((item:Data) => item.id && item.id === body.cardId);
      if (!card?.ciphertext || !card.iv) throw new RequestError('没有已登记的手机号',404);
      const decode = (s:string) => Uint8Array.from(atob(s), c=>c.charCodeAt(0));
      if (!config.NEXORA_CARD_KEY) throw new RequestError('号码服务暂不可用',503);
      const key = await crypto.subtle.importKey('raw',decode(config.NEXORA_CARD_KEY),'AES-GCM',false,['decrypt']);
      const rawNumber = new TextDecoder().decode(await crypto.subtle.decrypt({
        name:'AES-GCM',iv:decode(card.iv),additionalData:new TextEncoder().encode(row.key+':'+card.id)
      },key,decode(card.ciphertext)));
      const phone = rawNumber.trim().replace(/[\s()-]/g,'');
      if (!/^(?:\+225\d+|(?:(?:00)?225)?\d{8,10})$/.test(phone)) {
        throw new RequestError('未识别为手机号，普通银行卡号不可查看',422);
      }
      await db.prepare('INSERT INTO history (id, actor, date, action) VALUES (?, ?, ?, ?)')
        .bind(crypto.randomUUID(),staffName || name,new Date().toISOString(),'查看绑定手机号 · '+row.customer_id).run();
      return response({phone});
    }
    const audit = (action: string) => db.prepare(
      'INSERT INTO history (id, actor, date, action) SELECT ?, ?, ?, ? WHERE changes() = 1',
    ).bind(crypto.randomUUID(), staffName || name, new Date().toISOString(), action);
    if (body.action === 'password') {
      // 总管理员可重置任何员工邮箱的密码；员工只能修改自己的密码。
      const target = value(body.email, 254).toLowerCase();
      if (!target || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(target)) throw new RequestError('请填写有效邮箱');
      const isSelf = target === email;
      if (name !== admin && !isSelf) throw new RequestError('没有管理权限', 403);
      if (!isSelf) {
        const linked = await db.prepare('SELECT 1 FROM staff WHERE lower(email) = ?').bind(target).first();
        if (!linked && !isAdminEmail(target)) throw new RequestError('该邮箱不属于任何员工', 400);
      }
      const password = typeof body.password === 'string' ? body.password : '';
      if (password.length < 10 || password.length > 200) throw new RequestError('密码长度需为 10 至 200 位');
      const hashed = await hashPassword(password);
      await db.batch([
        db.prepare('INSERT INTO staff_auth (email, iterations, salt, hash, updated_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(email) DO UPDATE SET iterations = excluded.iterations, salt = excluded.salt, hash = excluded.hash, updated_at = excluded.updated_at')
          .bind(target, hashed.iterations, hashed.salt, hashed.hash, new Date().toISOString()),
        audit('设置登录密码 · ' + target),
      ]);
      return response({ ok: true });
    }
    if (body.action === 'staff') {
      if (name !== admin) throw new RequestError('没有管理权限', 403);
      if (typeof body.name !== 'string' || !(await knownEmployee(db, body.name))) throw new RequestError('负责人无效');
      const email = value(body.email).toLowerCase();
      if ((email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) || (isAdminEmail(email) && !(body.name === '四海' && email === config.NEXORA_THIRD_ADMIN_EMAIL?.trim().toLowerCase()))) {
        throw new RequestError('员工邮箱无效');
      }
      if (!Array.isArray(body.permissions) || body.permissions.some((item: string) => !all.includes(item))) {
        throw new RequestError('模块权限无效');
      }
      const row = await db.prepare('SELECT email, permissions FROM staff WHERE name = ?').bind(body.name).first<Staff>();
      const conflict = () => new RequestError('员工资料已被修改，请刷新后重试', 409);
      if (body.revision !== (row ? JSON.stringify([row.email,row.permissions]) : null)) throw conflict();
      const permissions = JSON.stringify([...new Set(body.permissions)]);
      const write = row
        ? db.prepare('UPDATE staff SET email=?, permissions=? WHERE name=? AND email IS ? AND permissions=?')
            .bind(email || null, permissions, body.name, row.email, row.permissions)
        : db.prepare('INSERT INTO staff(name,email,permissions) VALUES(?,?,?)').bind(body.name,email || null,permissions);
      const [saved] = await db.batch([write,audit('更新员工权限 · ' + body.name)]);
      if (saved.meta.changes !== 1) throw conflict();
      return response({ ok: true });
    }
    if (body.action === 'trash' || body.action === 'restore') {
      if (!access.includes('客户档案')) throw new RequestError('没有模块权限', 403);
      const key = value(body.key, 80);
      const row = await db.prepare('SELECT * FROM clients WHERE key = ?').bind(key).first<Client>();
      if (!row || (name !== admin && row.owner !== name)) throw new RequestError('客户记录不存在', 404);
      const deleting = body.action === 'trash';
      if (row.version !== body.version || deleting === Boolean(row.deleted_at)) throw new RequestError('记录已更新，请刷新后重试', 409);
      const [result] = await db.batch([
        db.prepare('UPDATE clients SET deleted_at = ?, version = version + 1 WHERE key = ? AND version = ? AND owner = ?')
          .bind(deleting ? new Date().toISOString() : null, key, row.version, row.owner),
        audit((deleting ? '移入回收站' : '从回收站恢复') + ' · ' + row.customer_id),
      ]);
      if (result.meta.changes !== 1) throw new RequestError('记录已更新，请刷新后重试', 409);
      return response({ ok: true });
    }
    if (body.action !== 'profile' && body.action !== 'points') throw new RequestError('操作无效');
    if (!access.includes(body.action === 'profile' ? '客户档案' : '积分权益')) throw new RequestError('没有模块权限', 403);
    const requested = value(body.key, 80);
    const proposed = body.draft;
    // A competing save can land between SELECT and UPDATE. Re-read after a
    // failed compare-and-swap only, never after an ambiguous network error.
    for (let attempt = 0; ; attempt++) {
      body.draft = proposed;
      const existing = requested ? await db.prepare('SELECT * FROM clients WHERE key = ?').bind(requested).first<Client>() : null;
      if (requested && (!existing || (name !== admin && existing.owner !== name) || existing.deleted_at)) throw new RequestError('客户记录不存在', 404);
      if (existing && body.version !== existing.version) {
        const base = body.base;
        if (body.action !== 'profile' || !base || base.key !== existing.key ||
            base.version !== body.version || !Number.isSafeInteger(body.version) ||
            body.version < 1 || body.version >= existing.version ||
            base.owner !== existing.owner || base.id !== existing.customer_id ||
            !body.draft || body.draft.key !== existing.key) {
          throw new RequestError('记录已更新，请刷新后重试',409);
        }
        body.draft = mergeDraft(base,body.draft,publicProfile(existing),source==='gpt');
      }
      const key = existing?.key ?? crypto.randomUUID();
      const previous = existing ? JSON.parse(existing.profile) : { points: 0, invited: 0, invites: 0, fee: 30, usd: 0, signs: [], signPoints: 0 };
      let profile, owner, customerId;
      if (body.action === 'profile') {
        const draft = body.draft;
        if (!draft || typeof draft !== 'object') throw new RequestError('客户档案无效');
        customerId = value(draft.id, 100);
        if (!customerId) throw new RequestError('请填写客户 ID');
        owner = name === admin ? value(draft.owner) : name;
        if (!(await knownEmployee(db, owner))) throw new RequestError('请选择客户负责人');
        profile = await profileData(draft, previous, key);
      } else {
        if (!existing) throw new RequestError('客户记录不存在', 404);
        points(previous, body.operation, body.amount);
        profile = previous;
        owner = existing.owner;
        customerId = existing.customer_id;
      }
      const serialized = JSON.stringify({ ...profile, updatedAt: new Date().toISOString() });
      const write = existing
        ? db.prepare('UPDATE clients SET profile = ?, customer_id = ?, owner = ?, version = version + 1 WHERE key = ? AND version = ? AND owner = ?')
            .bind(serialized, customerId, owner, key, existing.version, existing.owner)
        : db.prepare('INSERT INTO clients (key, customer_id, owner, version, profile) VALUES (?, ?, ?, 1, ?)')
            .bind(key, customerId, owner, serialized);
      const [result] = await db.batch([write, audit((body.action === 'profile' ? '保存客户' : '积分操作') + ' · ' + customerId)]);
      if (result.meta.changes !== 1) {
        if (attempt < 2 && existing && body.action === 'profile' && body.base) continue;
        throw new RequestError('记录已更新，请刷新后重试', 409);
      }
      return response({ ok: true });
    }
  } catch (error) { return failure(error); }
}
