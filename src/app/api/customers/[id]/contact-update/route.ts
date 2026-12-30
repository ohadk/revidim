import { q } from '../../../../../lib/db';
import { createTask, CONTACT_FIELDS } from '../../../../../lib/tasks';

/** POST /api/customers/:id/contact-update {changes: {field: newValue}, note?}
 *  Does NOT change the customer (Revidim stays the source): it creates a card with old → new values for the agency;
 *  once entered in Revidim, the next sync brings the new details. */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const lak = Number((await params).id);
  const body = await req.json().catch(() => null);
  const [c] = await q<Record<string, string | null>>(`SELECT ${Object.keys(CONTACT_FIELDS).join(', ')} FROM customers WHERE lak_num = $1`, [lak]);
  if (!c) return Response.json({ error: 'unknown customer' }, { status: 404 });
  const changes: { field: string; label: string; old: string | null; new: string }[] = [];
  for (const [f, v] of Object.entries(body?.changes ?? {})) {
    if (!(f in CONTACT_FIELDS) || typeof v !== 'string') continue;
    const nv = v.trim().slice(0, 200);
    if (nv !== (c[f] ?? '')) changes.push({ field: f, label: CONTACT_FIELDS[f], old: c[f] ?? null, new: nv });
  }
  if (!changes.length) return Response.json({ error: 'no changes' }, { status: 400 });
  const note = typeof body.note === 'string' ? body.note.trim().slice(0, 1000) || null : null;
  const id = await createTask({ lak_num: lak, kind: 'contact_update', created_by: req.headers.get('x-user') ?? 'api', payload: { changes, note } });
  return Response.json({ ok: true, id });
}
