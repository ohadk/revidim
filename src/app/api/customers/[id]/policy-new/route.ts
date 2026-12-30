import { q } from '../../../../../lib/db';
import { createTask } from '../../../../../lib/tasks';
import { SUBTYPES } from '../../../../../lib/labels';

/** POST /api/customers/:id/policy-new — a policy added on the site. Not written to the policies table (Revidim is the
 *  source): it becomes a card for the agency, shown on the customer as "ממתינה להזנה ברבידים", and closes by itself when
 *  the same policy number arrives from Revidim. */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const lak = Number((await params).id);
  const b = await req.json().catch(() => null);
  const s = (v: unknown, n = 80) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, n) : null);
  const subtype = typeof b?.subtype === 'string' && SUBTYPES[b.subtype] ? b.subtype : null;
  const policy_number = s(b?.policy_number, 40);
  if (!subtype || !policy_number) return Response.json({ error: 'נא לבחור סוג ולהזין מספר פוליסה' }, { status: 400 });
  const [c] = await q(`SELECT lak_num FROM customers WHERE lak_num = $1`, [lak]);
  if (!c) return Response.json({ error: 'unknown customer' }, { status: 404 });
  const [co] = b.company_code ? await q<{ name: string }>(`SELECT name FROM companies WHERE code = $1`, [Number(b.company_code)]) : [];
  const date = (v: unknown) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null);
  const payload = {
    subtype, product_type: SUBTYPES[subtype].type, subtype_label: SUBTYPES[subtype].he,
    company_code: b.company_code ? Number(b.company_code) : null, company_name: co?.name ?? s(b.company_name),
    policy_number, start_date: date(b.start_date), end_date: date(b.end_date),
    premium: s(b.premium, 20), car_number: s(b.car_number, 20), note: s(b.note, 1000),
  };
  const id = await createTask({ lak_num: lak, kind: 'policy_new', created_by: req.headers.get('x-user') ?? 'api', payload });
  return Response.json({ ok: true, id });
}
