import { resolveTask } from '../../../../lib/tasks';

/** POST /api/tasks/:id {status: 'done'|'skipped'|'open', note?} — the agency marks a card. */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const id = Number((await params).id);
  const body = await req.json().catch(() => null);
  if (!['done', 'skipped', 'open'].includes(body?.status)) return Response.json({ error: 'status: done | skipped | open' }, { status: 400 });
  const note = typeof body.note === 'string' ? body.note.trim().slice(0, 500) || null : null;
  const ok = await resolveTask(id, body.status, ((h) => h ?? 'api')(req.headers.get('x-user')), note);
  return ok ? Response.json({ ok: true }) : Response.json({ error: 'not found' }, { status: 404 });
}
