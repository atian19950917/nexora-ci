import { requireChatGPTUser } from '../chatgpt-auth';
import { isAdminEmail } from '../workbench-admin';

export const dynamic = 'force-dynamic';

export default async function BackupPage() {
  const user = await requireChatGPTUser('/backup');
  const isAdmin = isAdminEmail(user.email.trim().toLowerCase());
  return (
    <main style={{ maxWidth: 560, margin: '12vh auto', padding: 24 }}>
      <h1>数据库备份</h1>
      {isAdmin ? (
        <>
          <p>备份包含客户档案、回收站、员工权限和操作历史。</p>
          <p><a href="/api/workbench/backup" download>下载完整备份（JSON）</a></p>
          <p>点击后请在浏览器下载记录中查看文件。</p>
        </>
      ) : <p>只有总管理员可以下载完整备份。</p>}
      <p><a href="/">返回工作台</a></p>
    </main>
  );
}
