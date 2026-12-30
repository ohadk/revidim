import { q } from '../../../lib/db';
import { encrypt, encryptedDb } from '../../../lib/crypto';

/** POST /api/policy-checks {policy_key, verdict: 'active'|'inactive'|null, note?}  — null verdict clears the check.
 *  Stored in policy_checks (kept across re-imports) and the customer's status is recomputed immediately. */
export async function POST(req: Request) {
  const body = await req.json().catch(() => null);
  const key = typeof body?.policy_key === 'string' ? body.policy_key : null;
  const verdict = body?.verdict ?? null;
  if (!key || !['active', 'inactive', null].includes(verdict)) return Response.json({ error: 'policy_key and verdict (active|inactive|null) required' }, { status: 400 });
  const [pol] = await q<{ lak_num: number }>(`SELECT lak_num FROM life_policies WHERE policy_key = $1`, [key]);
  if (!pol) return Response.json({ error: 'unknown policy_key' }, { status: 404 });
  const auth = req.headers.get('authorization') ?? '';
  const who = auth.startsWith('Basic ') ? atob(auth.slice(6)).split(':')[0] : 'api';
  if (verdict === null) await q(`DELETE FROM policy_checks WHERE policy_key = $1`, [key]);
  else await q(`INSERT INTO policy_checks (policy_key, verdict, note, checked_by) VALUES ($1, $2, $3, $4)
                ON CONFLICT (policy_key) DO UPDATE SET verdict = $2, note = $3, checked_by = $4, checked_at = now()`,
    [key, verdict, (() => { const n = typeof body.note === 'string' && body.note.trim() ? body.note.trim().slice(0, 1000) : null;
      return n && encryptedDb() ? encrypt(n) : n; })(), who]);
  await q(`SELECT refresh_customer_status($1)`, [pol.lak_num]);
  const [c] = await q(`SELECT status, status_reason, needs_check_count FROM customers WHERE lak_num = $1`, [pol.lak_num]);
  return Response.json({ ok: true, customer: c });
}
