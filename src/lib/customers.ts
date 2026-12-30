import { q } from './db';
import { docRef, encryptedDb, queryTokens } from './crypto';

export type CustomerFilters = {
  q?: string;            // name / ID / phone / customer # / policy # / car #
  status?: string;       // active | needs_check | inactive (comma list)
  reason?: string;       // status_reason
  type?: string;         // elementary | life | pension (comma list) — customer has this type
  activeType?: string;   // customer has this type in force / confirmed
  subtype?: string;
  company?: string;
  activeSince?: string;
  includeDeleted?: boolean;
};

export function buildWhere(f: CustomerFilters) {
  const where: string[] = [];
  const params: unknown[] = [];
  const p = (v: unknown) => { params.push(v); return '$' + params.length; };
  if (f.q?.trim() && encryptedDb()) {
    // Encrypted DB: match keyed fingerprints (search_index) — every word must match; digits match ID/phone/car exactly,
    // customer # and policy numbers (not encrypted) as before.
    const s = f.q.trim();
    const { words, digits } = queryTokens(s);
    const conds: string[] = [];
    if (words.length) conds.push(`c.lak_num IN (SELECT lak_num FROM search_index WHERE token = ANY(${p(words)}) GROUP BY lak_num
      HAVING count(DISTINCT token) = ${words.length})`);
    const raw = s.replace(/\D/g, '');
    if (digits && !words.length) {
      const d = p(raw), dl = p('%' + raw + '%');
      conds.push(`(c.lak_num::text = ${d} OR c.lak_num IN (SELECT lak_num FROM search_index WHERE token = ${p(digits)})
        OR EXISTS (SELECT 1 FROM policies x WHERE x.lak_num=c.lak_num AND x.policy_number LIKE ${dl})
        OR EXISTS (SELECT 1 FROM life_policies x WHERE x.lak_num=c.lak_num AND x.policy_number LIKE ${dl}))`);
    }
    where.push(conds.length ? conds.join(' AND ') : 'false');
  } else if (f.q?.trim()) {
    const s = f.q.trim();
    const digits = s.replace(/\D/g, '');
    const like = p('%' + s + '%');
    const ors = [`c.full_name ILIKE ${like}`, `c.mail_name ILIKE ${like}`, `c.email ILIKE ${like}`,
      // allow "first last" as well as "last first"
      `concat_ws(' ', c.first_name, c.last_name) ILIKE ${like}`];
    if (digits.length >= 3) {
      const d = p(digits), dl = p('%' + digits + '%');
      ors.push(`c.lak_num::text = ${d}`, `ltrim(c.id_number,'0') LIKE ltrim(${d},'0') || '%'`,
        `regexp_replace(concat_ws(' ',c.phone_home,c.phone_home2,c.phone_work,c.phone_work2,c.phone_mobile,c.phone_mobile2,c.phone_mobile3),'\\D','','g') LIKE ${dl}`,
        `EXISTS (SELECT 1 FROM policies x WHERE x.lak_num=c.lak_num AND (x.policy_number LIKE ${dl} OR x.car_number = ${d}))`,
        `EXISTS (SELECT 1 FROM life_policies x WHERE x.lak_num=c.lak_num AND x.policy_number LIKE ${dl})`);
    }
    where.push('(' + ors.join(' OR ') + ')');
  }
  if (f.status) where.push(`c.status = ANY(${p(f.status.split(','))})`);
  if (f.reason) where.push(`c.status_reason = ANY(${p(f.reason.split(','))})`);
  if (f.type) where.push(`c.product_types && ${p(f.type.split(','))}::text[]`);
  if (f.activeType) where.push(`c.active_types && ${p(f.activeType.split(','))}::text[]`);
  if (f.subtype) where.push(`c.subtypes && ${p(f.subtype.split(','))}::text[]`);
  if (f.company) where.push(`(EXISTS (SELECT 1 FROM policies x WHERE x.lak_num=c.lak_num AND x.company_code=${p(Number(f.company))} AND x.status<>'deleted')
    OR EXISTS (SELECT 1 FROM life_policies x WHERE x.lak_num=c.lak_num AND x.company_code=$${params.length}))`);
  if (f.activeSince) where.push(`c.last_activity_date >= ${p(f.activeSince)}`);
  if (!f.includeDeleted) where.push('NOT c.is_deleted');
  return { sql: where.length ? 'WHERE ' + where.join(' AND ') : '', params };
}

const SORTS: Record<string, string> = {
  activity: 'c.last_activity_date DESC NULLS LAST, c.lak_num',
  name: 'c.full_name ASC NULLS LAST',
  lak: 'c.lak_num ASC',
  products: 'c.active_policy_count DESC, c.policy_count + c.life_policy_count DESC',
};

export async function listCustomers(f: CustomerFilters, opts: { page?: number; pageSize?: number; sort?: string } = {}) {
  const { sql, params } = buildWhere(f);
  const pageSize = Math.min(Math.max(opts.pageSize ?? 50, 1), 1000);
  const page = Math.max(1, opts.page ?? 1);
  // names are ciphertext on the encrypted DB, so a name sort falls back to customer number
  const sortKey = opts.sort === 'name' && encryptedDb() ? 'lak' : opts.sort ?? 'activity';
  const order = SORTS[sortKey] ?? SORTS.activity;
  const [rows, [{ total }]] = await Promise.all([
    q(`SELECT c.lak_num, c.full_name, c.id_number, c.city, coalesce(c.phone_mobile, c.phone_home, c.phone_work) AS phone, c.email,
              c.status, c.status_reason, c.product_types, c.active_types, c.needs_check_count,
              c.active_policy_count, c.policy_count, c.life_policy_count, c.document_count, c.claim_count,
              c.last_activity_date, c.last_policy_end_date, c.is_deleted,
              (SELECT json_agg(json_build_object('subtype', s.subtype, 'type', s.product_type, 'state', s.state, 'n', s.n) ORDER BY s.rank, s.n DESC)
                 FROM (SELECT subtype, product_type, state, count(*) n, min(rank) rank FROM (
                         SELECT subtype, product_type, CASE WHEN status='active' THEN 'active' ELSE 'past' END state,
                                CASE WHEN status='active' THEN 0 ELSE 2 END rank
                           FROM policies WHERE lak_num=c.lak_num AND status NOT IN ('deleted','quote')
                         UNION ALL
                         SELECT subtype, product_type, CASE status WHEN 'active' THEN 'active' WHEN 'unknown' THEN 'unknown' ELSE 'past' END,
                                CASE status WHEN 'active' THEN 0 WHEN 'unknown' THEN 1 ELSE 2 END
                           FROM life_policies WHERE lak_num=c.lak_num) u
                       GROUP BY 1,2,3) s) AS products
       FROM customers c ${sql} ORDER BY ${order} LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`, params),
    q<{ total: number }>(`SELECT count(*)::int total FROM customers c ${sql}`, params),
  ]);
  return { rows, total, page, pageSize };
}

/** Everything we know about one customer — used by the UI, the REST API and the JSON export. */
export async function getCustomerFull(lak: number) {
  const [customer] = await q(`SELECT c.*, a.name AS agent_name FROM customers c LEFT JOIN agents a ON a.code = c.agent_code WHERE c.lak_num = $1`, [lak]);
  if (!customer) return null;
  const [policies, endorsements, life, coverages, documents, claims, notes, comms, contacts, activity] = await Promise.all([
    q(`SELECT p.*, co.name AS company_name, a.name AS agent_name, r.policy_number AS renewed_by_number, r.end_date AS renewed_until
         FROM policies p LEFT JOIN companies co ON co.code = p.company_code LEFT JOIN agents a ON a.code = p.agent_code
         LEFT JOIN policies r ON r.id = p.renewed_by
       WHERE p.lak_num = $1 ORDER BY (p.status = 'active') DESC, p.end_date DESC NULLS LAST`, [lak]),
    q(`SELECT e.id, e.policy_id, e.endorsement_no, e.start_date, e.end_date, e.is_cancellation, e.is_renewal, e.is_deleted,
              e.premium, e.net_premium
       FROM policy_endorsements e JOIN policies p ON p.id = e.policy_id WHERE p.lak_num = $1 ORDER BY e.policy_id, e.endorsement_no`, [lak]),
    q(`SELECT l.*, co.name AS company_name, m.name AS employer_name,
              pc.verdict AS check_verdict, pc.note AS check_note, pc.checked_at, pc.checked_by
         FROM life_policies l LEFT JOIN companies co ON co.code = l.company_code LEFT JOIN employers m ON m.code = l.employer_code
         LEFT JOIN policy_checks pc ON pc.policy_key = l.policy_key
       WHERE l.lak_num = $1 ORDER BY (l.status='active') DESC, (l.status='unknown') DESC, l.start_date DESC NULLS LAST`, [lak]),
    q(`SELECT c.id, c.life_policy_id, c.line_no, c.product_name, c.plan_name, c.product_type, c.subtype, c.start_date, c.premium,
              c.sum_insured, c.duration_years, c.until_age, c.status_code
         FROM life_coverages c JOIN life_policies l ON l.id = c.life_policy_id WHERE l.lak_num = $1 ORDER BY c.life_policy_id, c.line_no`, [lak]),
    q(`SELECT d.id, d.rt_num, d.file_key, d.policy_number, d.claim_number, d.description, d.doc_date, d.doc_type, cl.label AS doc_type_label,
              d.source, d.file_path, d.file_size, d.is_deleted, d.policy_key, d.link_source, d.in_storage, d.origin, d.rt_num AS _rt, d.lak_num AS _lak, d.doc_ref
       FROM documents d LEFT JOIN code_labels cl ON cl.kind = 51 AND cl.code = d.doc_type
       WHERE d.lak_num = $1 ORDER BY d.doc_date DESC NULLS LAST, d.id DESC`, [lak]),
    q(`SELECT t.*, co.name AS company_name, st.label AS status_label FROM claims t
         LEFT JOIN companies co ON co.code = t.company_code LEFT JOIN code_labels st ON st.kind = 83 AND st.code = t.status_code
       WHERE t.lak_num = $1 ORDER BY t.open_date DESC NULLS LAST`, [lak]),
    q(`SELECT n.id, n.policy_number, n.claim_number, n.note_date, n.written_date, n.text, n.user_code, u.label AS user_name,
              n.kind_code, k.label AS kind_label, n.status_code, s.label AS status_label, n.is_done, n.is_deleted, n.origin, n.created_by
         FROM notes n LEFT JOIN code_labels u ON u.kind = 28 AND u.code = n.user_code
         LEFT JOIN code_labels k ON k.kind = 30 AND k.code = n.kind_code LEFT JOIN code_labels s ON s.kind = 29 AND s.code = n.status_code
       WHERE n.lak_num = $1 ORDER BY coalesce(n.note_date, n.written_date) DESC NULLS LAST, n.id DESC`, [lak]),
    q(`SELECT id, channel, sent_date, subject, sender, recipient, policy_number, claim_number, attachment, body, remarks, is_deleted
       FROM communications WHERE lak_num = $1 ORDER BY sent_date DESC NULLS LAST`, [lak]),
    q(`SELECT id, name, phone_home, phone_work, phone_mobile, phone_mobile2, fax, email, address, city, remarks, is_deleted
       FROM contacts WHERE lak_num = $1`, [lak]),
    q(`SELECT op, at_date, at_time, user_id, params FROM activity_log WHERE lak_num = $1 ORDER BY at_date DESC NULLS LAST, at_time DESC LIMIT 200`, [lak]),
  ]);
  const group = <T extends Record<string, any>>(rows: T[], key: string) => {
    const m = new Map<number, T[]>();
    for (const r of rows) (m.get(r[key]) ?? m.set(r[key], []).get(r[key])!).push(r);
    return m;
  };
  const byPolicy = group(endorsements, 'policy_id'), byLife = group(coverages, 'life_policy_id');
  // comments made in the web app, by the document's stable doc_ref (computed here for the local, un-synced DB)
  const refOf = (d: any) => d.doc_ref ?? docRef({ lak_num: d._lak, rt_num: d._rt, file_key: d.file_key, doc_date: d.doc_date });
  const comments = new Map((await q<{ doc_ref: string; n: number }>(`SELECT doc_ref, count(*)::int n FROM document_comments WHERE lak_num = $1 GROUP BY 1`, [lak]))
    .map((r) => [r.doc_ref, r.n]));
  return {
    customer,
    policies: policies.map((p) => ({ ...p, endorsements: byPolicy.get(p.id) ?? [] })),
    life_policies: life.map((l) => ({ ...l, coverages: byLife.get(l.id) ?? [] })),
    documents: documents.map((d) => {
      // on the hosted (encrypted) copy only uploaded files can be opened
      const notSynced = encryptedDb() && !d.in_storage;
      const { _lak, _rt, ...rest } = d;
      return { ...rest, comment_count: comments.get(refOf(d)) ?? 0,
        url: d.file_path && !notSynced ? `/api/documents/${d.id}` : null, not_synced: !!d.file_path && notSynced };
    }),
    claims, notes, communications: comms, contacts, recent_activity: activity,
  };
}
export type CustomerFull = NonNullable<Awaited<ReturnType<typeof getCustomerFull>>>;
