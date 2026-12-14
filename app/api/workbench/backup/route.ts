import { env } from 'cloudflare:workers';
import { getSessionUser } from '../../../auth';
import { isAdminEmail } from '../../../workbench-admin';

export const dynamic = 'force-dynamic';

const headers = {
  'Cache-Control': 'private, no-store',
  'X-Content-Type-Options': 'nosniff',
};

export async function GET() {
  const user = await getSessionUser();
  if (!user) {
    return Response.json({ error: '请先登录工作台' }, { status: 401, headers });
  }
  if (!isAdminEmail(user.email.trim().toLowerCase())) {
    return Response.json({ error: '只有总管理员可以下载完整备份' }, { status: 403, headers });
  }
  try {
    const db = env.DB;
    if (!db) throw new Error('数据库尚未配置');
    const [clients, staff, history] = await db.batch([
      db.prepare('SELECT * FROM clients ORDER BY rowid'),
      db.prepare('SELECT * FROM staff ORDER BY rowid'),
      db.prepare('SELECT * FROM history ORDER BY rowid'),
    ]);
    for (const result of [clients, staff, history]) {
      if (!result.success) throw new Error('Incomplete backup query');
    }
    const exportedAt = new Date().toISOString();
    const tables = { clients: clients.results, staff: staff.results, history: history.results };
    return Response.json({
      format: 'nexora-ci-database-backup',
      version: 1,
      exportedAt,
      counts: { clients: tables.clients.length, staff: tables.staff.length, history: tables.history.length },
      tables,
    }, {
      headers: {
        ...headers,
        'Content-Disposition': `attachment; filename="Nexora-CI-backup-${exportedAt.replace(/[:.]/g, '-')}.json"`,
      },
    });
  } catch {
    return Response.json({ error: '生成完整备份失败，请重试' }, { status: 500, headers });
  }
}
