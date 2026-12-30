import { NextResponse } from 'next/server';
import { checkCredentials, createSession, SESSION_COOKIE, SESSION_HOURS } from '../../../lib/session';

export const runtime = 'nodejs';

/** POST /api/login {username, password} → sets the session cookie. */
export async function POST(req: Request) {
  const body = await req.json().catch(() => null);
  const user = typeof body?.username === 'string' ? body.username.trim() : '';
  const pass = typeof body?.password === 'string' ? body.password : '';
  if (!checkCredentials(user, pass)) {
    await new Promise((r) => setTimeout(r, 600)); // slow down guessing
    return NextResponse.json({ error: 'שם משתמש או סיסמה שגויים' }, { status: 401 });
  }
  const res = NextResponse.json({ ok: true });
  res.cookies.set(SESSION_COOKIE, createSession(user), {
    httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production' && !!process.env.VERCEL,
    path: '/', maxAge: SESSION_HOURS * 3600,
  });
  return res;
}
