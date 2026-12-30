import { NextResponse, type NextRequest } from 'next/server';

// UI: HTTP Basic (APP_USER / APP_PASSWORD).  API: same, or `Authorization: Bearer <API_TOKEN>` for integrations.
export function middleware(req: NextRequest) {
  const auth = req.headers.get('authorization') ?? '';
  const isApi = req.nextUrl.pathname.startsWith('/api/');
  if (isApi && process.env.API_TOKEN && auth === `Bearer ${process.env.API_TOKEN}`) return NextResponse.next();
  if (auth.startsWith('Basic ')) {
    const [user, ...rest] = atob(auth.slice(6)).split(':');
    if (user === process.env.APP_USER && rest.join(':') === process.env.APP_PASSWORD) return NextResponse.next();
  }
  return new NextResponse(isApi ? JSON.stringify({ error: 'unauthorized' }) : 'Authentication required', {
    status: 401,
    headers: isApi ? { 'content-type': 'application/json' } : { 'WWW-Authenticate': 'Basic realm="Revidim", charset="UTF-8"' },
  });
}

export const config = { runtime: 'nodejs', matcher: ['/((?!_next/static|_next/image|favicon.ico).*)'] };
