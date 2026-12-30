import { q } from '../../../../../lib/db';
import { encrypt, encryptedDb } from '../../../../../lib/crypto';
import { createTask } from '../../../../../lib/tasks';

/** POST /api/customers/:id/notes {text, policy_number?} — note added in the web app (+ a card for the agency). */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const lak = Number((await params).id);
  const body = await req.json().catch(() => null);
  const text = typeof body?.text === 'string' ? body.text.trim().slice(0, 4000) : '';
  if (!text) return Response.json({ error: 'text required' }, { status: 400 });
  const [c] = await q<{ lak_num: number }>(`SELECT lak_num FROM customers WHERE lak_num = $1`, [lak]);
  if (!c) return Response.json({ error: 'unknown customer' }, { status: 404 });
  const who = req.headers.get('x-user') ?? 'api';
  const policy = typeof body.policy_number === 'string' && body.policy_number.trim() ? body.policy_number.trim().slice(0, 40) : null;
  const today = new Date().toISOString().slice(0, 10);
  const [n] = await q<{ id: number }>(`INSERT INTO notes (lak_num, policy_number, note_date, written_date, text, origin, created_by)
    VALUES ($1, $2, $3, $3, $4, 'cloud', $5) RETURNING id`, [lak, policy, today, encryptedDb() ? encrypt(text) : text, who]);
  await createTask({ lak_num: lak, kind: 'note', created_by: who, payload: { note_id: n.id, text, policy_number: policy, date: today } });
  return Response.json({ ok: true, id: n.id });
}
