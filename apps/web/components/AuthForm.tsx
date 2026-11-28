'use client';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useEffect, useState, type FormEvent } from 'react';
import { api } from '@/lib/api';

function safeNext(next: string | null): string {
  return next && next.startsWith('/') && !next.startsWith('//') ? next : '/inbox';
}

export function AuthForm({ mode }: { mode: 'login' | 'signup' }) {
  const params = useSearchParams();
  const next = params.get('next');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [allowSignup, setAllowSignup] = useState(false);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    setReady(true);
    api<{ allowSignup: boolean }>('/api/auth/config')
      .then((c) => setAllowSignup(c.allowSignup))
      .catch(() => {});
  }, []);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api(`/api/auth/${mode}`, { method: 'POST', json: { email, password } });
      location.assign(safeNext(next));
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  const qs = next ? `?next=${encodeURIComponent(next)}` : '';
  return (
    // method=post: if submitted before hydration, credentials must never end up in the URL
    <form className="card center stack" method="post" data-ready={ready} onSubmit={submit}>
      <h2 style={{ margin: 0 }}>{mode === 'login' ? '로그인' : '회원가입'}</h2>
      <label className="stack">
        <span className="muted">이메일</span>
        <input
          type="email"
          name="email"
          autoComplete="email"
          required
          value={email}
          onChange={(e) => setEmail(e.target.value)}
        />
      </label>
      <label className="stack">
        <span className="muted">비밀번호 (8자 이상)</span>
        <input
          type="password"
          name="password"
          autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
          required
          minLength={8}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
      </label>
      {error && <div className="error" role="alert">{error}</div>}
      <button className="primary" disabled={busy} type="submit">
        {mode === 'login' ? '로그인' : '가입하기'}
      </button>
      {mode === 'login' && allowSignup && <Link href={`/signup${qs}`}>계정 만들기</Link>}
      {mode === 'signup' && <Link href={`/login${qs}`}>이미 계정이 있어요</Link>}
    </form>
  );
}
