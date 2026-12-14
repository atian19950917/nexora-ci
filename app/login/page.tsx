import { redirect } from 'next/navigation';
import { getSessionUser } from '../auth';
import LoginForm from './login-form';

export const dynamic = 'force-dynamic';

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ return_to?: string }>;
}) {
  const params = await searchParams;
  const requested = params?.return_to;
  const returnTo = requested && requested.startsWith('/') && !requested.startsWith('//') ? requested : '/workbench';

  if (await getSessionUser()) redirect(returnTo);

  return (
    <main
      style={{
        minHeight: '100vh',
        margin: 0,
        display: 'grid',
        placeItems: 'center',
        padding: 24,
        background: 'linear-gradient(160deg, #f0f6f2 0%, #e6efe9 100%)',
        fontFamily: 'system-ui, -apple-system, "Segoe UI", sans-serif',
        color: '#17392e',
      }}
    >
      <section
        style={{
          width: '100%',
          maxWidth: 420,
          background: '#ffffff',
          border: '1px solid #dce5df',
          borderTop: '4px solid #e9ad32',
          borderRadius: 16,
          padding: '32px 28px 26px',
          boxShadow: '0 18px 40px rgba(9, 60, 44, 0.12)',
        }}
      >
        <img
          src="/nexora-logo.webp"
          alt="Nexora Securities"
          width={88}
          height={88}
          style={{ borderRadius: 12, display: 'block' }}
        />
        <h1 style={{ margin: '16px 0 4px', fontSize: 26, letterSpacing: '-0.02em', color: '#093c2c' }}>Nexora CI 工作台</h1>
        <p style={{ margin: '0 0 22px', color: '#557065', fontSize: 14 }}>科特迪瓦客户档案与员工业务工作台</p>
        <LoginForm returnTo={returnTo} />
        <p style={{ color: '#7a8b83', fontSize: 13, margin: '18px 0 0', lineHeight: 1.6 }}>
          使用管理员分配的邮箱和密码登录。忘记密码请联系总管理员重置。
        </p>
      </section>
      <p style={{ marginTop: 18, color: '#7a8b83', fontSize: 12 }}>BRVM · XOF · UTC+0</p>
    </main>
  );
}
