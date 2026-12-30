import { q } from '../../../lib/db';
import { encrypt, encryptedDb } from '../../../lib/crypto';

const REASONS = ['price', 'other_agent', 'sold', 'cancelled', 'other'];

/** POST /api/renewal-marks {policy_key, decision: 'not_renewing' | null, reason?, note?} — null clears the mark. */
export async function POST(req: Request) {
  const b = await req.json().catch(() => null);
  const key = typeof b?.policy_key === 'string' ? b.policy_key : null;
  if (!key || !['not_renewing', null].includes(b.decision)) return Response.json({ error: 'policy_key and decision required' }, { status: 400 });
  const [p] = await q(`SELECT 1 FROM policies WHERE policy_key = $1`, [key]);
  if (!p) return Response.json({ error: 'unknown policy' }, { status: 404 });
  if (b.decision === null) { await q(`DELETE FROM renewal_marks WHERE policy_key = $1`, [key]); return Response.json({ ok: true }); }
  const reason = REASONS.includes(b.reason) ? b.reason : 'other';
  const note = typeof b.note === 'string' && b.note.trim() ? b.note.trim().slice(0, 500) : null;
  await q(`INSERT INTO renewal_marks (policy_key, decision, reason, note, marked_by) VALUES ($1, 'not_renewing', $2, $3, $4)
    ON CONFLICT (policy_key) DO UPDATE SET decision = 'not_renewing', reason = $2, note = $3, marked_by = $4, marked_at = now()`,
    [key, reason, note && encryptedDb() ? encrypt(note) : note, req.headers.get('x-user') ?? 'api']);
  return Response.json({ ok: true });
}
