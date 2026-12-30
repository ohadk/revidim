import { q } from './db';

export async function getDashboard() {
  const [status, types, subtypes, renewals, renewalCounts, review, companies, lastImport] = await Promise.all([
    q<{ status: string; n: number }>(`SELECT status, count(*)::int n FROM customers WHERE NOT is_deleted GROUP BY 1`),
    // customers per product type: total vs active (in force / confirmed) vs unknown
    q<{ type: string; customers: number; active: number; unknown: number }>(`
      SELECT t.type, count(*)::int customers,
             count(*) FILTER (WHERE t.type = ANY(c.active_types))::int active,
             count(*) FILTER (WHERE t.type <> 'elementary' AND NOT t.type = ANY(c.active_types) AND c.needs_check_count > 0
                              AND EXISTS (SELECT 1 FROM life_policies l WHERE l.lak_num=c.lak_num AND l.product_type=t.type AND l.status='unknown'
                                          AND (l.expected_end_date IS NULL OR l.expected_end_date >= current_date)))::int unknown
        FROM customers c, unnest(c.product_types) AS t(type) WHERE NOT c.is_deleted GROUP BY 1`),
    q<{ type: string; subtype: string; active: number; unknown: number; total: number }>(`
      SELECT product_type type, subtype, count(*) FILTER (WHERE status='active')::int active, 0 unknown, count(*)::int total
        FROM policies WHERE status NOT IN ('deleted','quote') GROUP BY 1,2
      UNION ALL
      SELECT product_type, subtype, count(*) FILTER (WHERE status='active')::int,
             count(*) FILTER (WHERE status='unknown' AND (expected_end_date IS NULL OR expected_end_date >= current_date))::int, count(*)::int
        FROM life_policies GROUP BY 1,2`),
    q(`SELECT p.id, p.lak_num, c.full_name, coalesce(c.phone_mobile, c.phone_home) phone, p.subtype, p.product_type, p.product_name,
              co.name company_name, p.policy_number, p.end_date, p.car_number
         FROM policies p JOIN customers c ON c.lak_num = p.lak_num LEFT JOIN companies co ON co.code = p.company_code
        WHERE p.status = 'active' AND p.renewed_by IS NULL AND p.end_date BETWEEN current_date AND current_date + 30
          AND NOT EXISTS (SELECT 1 FROM renewal_marks m WHERE m.policy_key = p.policy_key)
        ORDER BY p.end_date LIMIT 8`),
    q<{ d30: number; d60: number; d90: number }>(`SELECT
        count(*) FILTER (WHERE end_date <= current_date + 30)::int d30, count(*) FILTER (WHERE end_date <= current_date + 60)::int d60,
        count(*)::int d90 FROM policies p WHERE status='active' AND renewed_by IS NULL AND end_date BETWEEN current_date AND current_date + 90
          AND NOT EXISTS (SELECT 1 FROM renewal_marks m WHERE m.policy_key = p.policy_key)`),
    q<{ policies: number; customers: number; checked: number }>(`SELECT
        count(*) FILTER (WHERE status='unknown' AND (expected_end_date IS NULL OR expected_end_date >= current_date))::int policies,
        count(DISTINCT lak_num) FILTER (WHERE status='unknown' AND (expected_end_date IS NULL OR expected_end_date >= current_date))::int customers,
        (SELECT count(*)::int FROM policy_checks) checked
        FROM life_policies l WHERE EXISTS (SELECT 1 FROM customers c WHERE c.lak_num = l.lak_num AND NOT c.is_deleted)`),
    q<{ name: string; active: number }>(`SELECT co.name, count(*)::int active FROM policies p JOIN companies co ON co.code=p.company_code
        WHERE p.status='active' GROUP BY 1 ORDER BY 2 DESC LIMIT 8`),
    q(`SELECT finished_at FROM import_runs WHERE finished_at IS NOT NULL ORDER BY id DESC LIMIT 1`),
  ]);
  return { status: Object.fromEntries(status.map((r) => [r.status, r.n])), types, subtypes, renewals, renewalCounts: renewalCounts[0],
    review: review[0], companies, lastImport: lastImport[0]?.finished_at ?? null };
}

export async function getRenewals(days: number, includeRenewed: boolean, type?: string, includeMarked = false) {
  return q(`SELECT p.id, p.policy_key, m.decision, m.reason AS mark_reason, m.note AS mark_note, m.marked_by, m.marked_at, p.lak_num, c.full_name, coalesce(c.phone_mobile, c.phone_home, c.phone_work) phone, c.email,
                   p.subtype, p.product_type, p.product_name, co.name company_name, p.policy_number, p.start_date, p.end_date,
                   p.car_number, p.premium_total, p.renewed_by, r.policy_number renewed_by_number
              FROM policies p JOIN customers c ON c.lak_num = p.lak_num LEFT JOIN companies co ON co.code = p.company_code
              LEFT JOIN policies r ON r.id = p.renewed_by
              LEFT JOIN renewal_marks m ON m.policy_key = p.policy_key
             WHERE p.status = 'active' AND p.end_date BETWEEN current_date - 7 AND current_date + $1::int
               AND ($2 OR p.renewed_by IS NULL) AND ($3::text IS NULL OR p.subtype = $3) AND ($4 OR m.policy_key IS NULL)
             ORDER BY p.end_date, c.full_name`, [days, includeRenewed, type ?? null, includeMarked]);
}

export async function getReviewQueue(opts: { subtype?: string; type?: string; page: number; scope: 'open' | 'ended' | 'checked' }) {
  const where = opts.scope === 'checked' ? `l.status <> 'unknown'`
    : opts.scope === 'ended' ? `l.status = 'unknown' AND l.expected_end_date < current_date`
    : `l.status = 'unknown' AND (l.expected_end_date IS NULL OR l.expected_end_date >= current_date)`;
  const params: unknown[] = [];
  let extra = '';
  if (opts.type) { params.push(opts.type); extra += ` AND l.product_type = $${params.length}`; }
  if (opts.subtype) { params.push(opts.subtype); extra += ` AND l.subtype = $${params.length}`; }
  const pageSize = 40;
  const [rows, [{ total }]] = await Promise.all([
    q(`SELECT l.id, l.policy_key, l.lak_num, c.full_name, c.id_number, coalesce(c.phone_mobile, c.phone_home, c.phone_work) phone,
              c.birth_date, l.product_type, l.subtype, l.title, co.name company_name, l.policy_number, l.start_date, l.expected_end_date,
              l.premium_total, l.coverage_count, l.employer_paid, m.name employer_name, l.status, pc.note check_note, pc.checked_at
         FROM life_policies l JOIN customers c ON c.lak_num = l.lak_num LEFT JOIN companies co ON co.code = l.company_code
         LEFT JOIN employers m ON m.code = l.employer_code LEFT JOIN policy_checks pc ON pc.policy_key = l.policy_key
        WHERE ${where}${extra} AND NOT c.is_deleted
        ORDER BY ${opts.scope === 'checked' ? 'pc.checked_at DESC' : 'l.start_date DESC NULLS LAST'}, l.id
        LIMIT ${pageSize} OFFSET ${(opts.page - 1) * pageSize}`, params),
    q<{ total: number }>(`SELECT count(*)::int total FROM life_policies l JOIN customers c ON c.lak_num=l.lak_num WHERE ${where}${extra} AND NOT c.is_deleted`, params),
  ]);
  return { rows, total, pageSize };
}
