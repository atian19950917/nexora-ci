'use client';

import { useState } from 'react';

export default function LoginForm({ returnTo }: { returnTo: string }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const response = await fetch('/api/session', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password }),
      });
      const payload = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) {
        setError(payload.error || '登录失败，请重试');
        setBusy(false);
        return;
      }
      window.location.replace(returnTo);
    } catch {
      setError('网络异常，请重试');
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} style={{ display: 'grid', gap: 14 }}>
      <label style={{ display: 'grid', gap: 6 }}>
        登录邮箱
        <input
          name="email"
          type="email"
          autoComplete="username"
          required
          value={email}
          onChange={event => setEmail(event.target.value)}
          style={{ padding: 11, border: '1px solid #d5dfd9', borderRadius: 8, background: '#fff', color: '#17392e' }}
        />
      </label>
      <label style={{ display: 'grid', gap: 6 }}>
        密码
        <input
          name="password"
          type="password"
          autoComplete="current-password"
          required
          minLength={10}
          value={password}
          onChange={event => setPassword(event.target.value)}
          style={{ padding: 11, border: '1px solid #d5dfd9', borderRadius: 8, background: '#fff', color: '#17392e' }}
        />
      </label>
      {error ? <p role="alert" style={{ margin: 0, color: '#a3311f', background: '#fdeceb', padding: 10, borderRadius: 8 }}>{error}</p> : null}
      <button
        type="submit"
        disabled={busy}
        style={{ padding: '12px 16px', border: 0, borderRadius: 8, background: '#08734b', color: 'white', fontWeight: 600, cursor: busy ? 'progress' : 'pointer' }}
      >
        {busy ? '正在登录…' : '登录工作台'}
      </button>
    </form>
  );
}
