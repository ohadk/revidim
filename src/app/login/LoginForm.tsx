'use client';
import { useState } from 'react';

export default function LoginForm({ next }: { next: string }) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [show, setShow] = useState(false);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setBusy(true); setError(null);
    try {
      const res = await fetch('/api/login', { method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ username: f.get('username'), password: f.get('password') }) });
      if (res.ok) { window.location.assign(next); return; }
      setError((await res.json().catch(() => null))?.error ?? 'הכניסה נכשלה');
    } catch { setError('אין חיבור לשרת, נסו שוב'); }
    setBusy(false);
  }

  return (
    <form className="login-form" onSubmit={onSubmit} noValidate>
      <label>שם משתמש
        <input name="username" autoComplete="username" autoFocus required dir="ltr" />
      </label>
      <label>סיסמה
        <span className="pw-wrap">
          <input name="password" type={show ? 'text' : 'password'} autoComplete="current-password" required dir="ltr" />
          <button type="button" className="pw-toggle" onClick={() => setShow(!show)} aria-label={show ? 'הסתרת סיסמה' : 'הצגת סיסמה'}>
            {show ? 'הסתר' : 'הצג'}
          </button>
        </span>
      </label>
      {error && <div className="login-error" role="alert">{error}</div>}
      <button className="btn login-btn" disabled={busy}>{busy ? 'נכנסים…' : 'כניסה'}</button>
    </form>
  );
}
