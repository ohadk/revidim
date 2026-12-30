// "עדכונים לרבידים": changes made in the web app that the agency enters into Revidim by hand.
// The sync never writes to Revidim (risk of corrupting its dBase files); instead every change made here becomes a card
// with all the details, and the agency marks it done (entered in Revidim) or skipped.
import { q } from './db';
import { encryptJson, encryptedDb } from './crypto';

export type TaskKind = 'note' | 'document' | 'contact_update' | 'policy_new';
export type Task = {
  id: number; lak_num: number; kind: TaskKind; policy_key: string | null; document_id: number | null;
  payload: any; status: 'open' | 'done' | 'skipped'; created_by: string | null; created_at: string;
  resolved_by: string | null; resolved_at: string | null; resolution_note: string | null;
  customer_name?: string | null; id_number?: string | null; policy_number?: string | null; policy_company?: string | null;
};

const enc = (v: unknown) => (encryptedDb() ? encryptJson(v) : JSON.stringify(v));

export async function createTask(t: { lak_num: number; kind: TaskKind; payload: unknown; created_by: string; policy_key?: string | null; document_id?: number | null }) {
  const [r] = await q<{ id: number }>(`INSERT INTO agency_tasks (lak_num, kind, policy_key, document_id, payload, created_by)
    VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`, [t.lak_num, t.kind, t.policy_key ?? null, t.document_id ?? null, enc(t.payload), t.created_by]);
  return r.id;
}

export async function listTasks(status: 'open' | 'closed', lak?: number): Promise<Task[]> {
  const rows = await q<Task>(`SELECT t.*, c.full_name AS customer_name, c.id_number,
      coalesce(p.policy_number, l.policy_number) AS policy_number, coalesce(pc.name, lc.name) AS policy_company
      FROM agency_tasks t
      LEFT JOIN customers c ON c.lak_num = t.lak_num
      LEFT JOIN policies p ON p.policy_key = t.policy_key LEFT JOIN companies pc ON pc.code = p.company_code
      LEFT JOIN life_policies l ON l.policy_key = t.policy_key LEFT JOIN companies lc ON lc.code = l.company_code
     WHERE ${status === 'open' ? `t.status = 'open'` : `t.status <> 'open'`} ${lak ? 'AND t.lak_num = $1' : ''}
     ORDER BY ${status === 'open' ? 't.created_at' : 't.resolved_at DESC'} LIMIT 300`, lak ? [lak] : []);
  // payload: decrypted JSON on the hosted DB (q decrypts), JSON text locally
  return rows.map((r) => ({ ...r, payload: typeof r.payload === 'string' ? JSON.parse(r.payload) : r.payload }));
}

export async function openTaskCount(): Promise<number> {
  const [r] = await q<{ n: number }>(`SELECT count(*)::int n FROM agency_tasks WHERE status = 'open'`);
  return r?.n ?? 0;
}

export async function resolveTask(id: number, status: 'done' | 'skipped' | 'open', by: string, note?: string | null) {
  const [r] = await q<{ id: number }>(`UPDATE agency_tasks SET status = $2,
      resolved_by = CASE WHEN $2 = 'open' THEN NULL ELSE $3 END, resolved_at = CASE WHEN $2 = 'open' THEN NULL ELSE now() END,
      resolution_note = CASE WHEN $2 = 'open' THEN NULL ELSE $4 END
    WHERE id = $1 RETURNING id`, [id, status, by, note ?? null]);
  return !!r;
}

/** Contact fields the web app can propose a change for (shown on the card as old → new). */
export const CONTACT_FIELDS: Record<string, string> = {
  phone_mobile: 'נייד', phone_mobile2: 'נייד 2', phone_home: 'טלפון בבית', phone_work: 'טלפון בעבודה', email: 'אימייל',
  address: 'כתובת', city: 'עיר', zip: 'מיקוד', mail_address: 'כתובת למכתבים', mail_city: 'עיר למכתבים',
};
