import { NextResponse, type NextRequest } from 'next/server';
import { readSession, checkCredentials, SESSION_COOKIE } from './lib/session';

// UI: login page → signed session cookie.
// Sync agent: /api/agent/* with `Bearer <AGENT_TOKEN>`.
// API: the session cookie, `Authorization: Bearer <API_TOKEN>` (integrations) or HTTP Basic (scripts / curl).
const PUBLIC = new Set(['/login', '/api/login']);

export function middleware(req: NextRequest) {
  const { pathname, search } = req.nextUrl;
  const isApi = pathname.startsWith('/api/');
  const headers = new Headers(req.headers);
  headers.delete('x-user'); // never trust a client-supplied user
  headers.set('x-pathname', pathname);
  const pass = (user?: string) => { if (user) headers.set('x-user', user); return NextResponse.next({ request: { headers } }); };

  if (PUBLIC.has(pathname)) return pass();

  // the agency PC's sync agent: its own token only (never a user session)
  if (pathname.startsWith('/api/agent/')) {
    const ok = !!process.env.AGENT_TOKEN && req.headers.get('authorization') === `Bearer ${process.env.AGENT_TOKEN}`;
    return ok ? pass('agent') : NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  }

  const user = readSession(req.cookies.get(SESSION_COOKIE)?.value);
  if (user) return pass(user);

  if (isApi) {
    const auth = req.headers.get('authorization') ?? '';
    if (process.env.API_TOKEN && auth === `Bearer ${process.env.API_TOKEN}`) return pass('api');
    if (auth.startsWith('Basic ')) {
      const [u, ...rest] = Buffer.from(auth.slice(6), 'base64').toString('utf8').split(':');
      if (checkCredentials(u, rest.join(':'))) return pass(u);
    }
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  }
  const url = req.nextUrl.clone();
  url.pathname = '/login';
  url.search = pathname === '/' ? '' : '?next=' + encodeURIComponent(pathname + search);
  return NextResponse.redirect(url);
}

export const config = { runtime: 'nodejs', matcher: ['/((?!_next/static|_next/image|favicon.ico).*)'] };
