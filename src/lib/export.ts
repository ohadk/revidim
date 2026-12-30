import ExcelJS from 'exceljs';
import { q } from './db';
import { buildWhere, type CustomerFilters } from './customers';

// Flat, integration-friendly views. Column names are stable English snake_case.
const CUSTOMER_COLS = `c.lak_num AS customer_number, c.id_number, c.first_name, c.last_name, c.full_name, c.status, c.status_reason,
  array_to_string(c.product_types, ',') AS product_types, array_to_string(c.active_types, ',') AS active_types,
  array_to_string(c.subtypes, ',') AS subtypes, c.needs_check_count,
  c.active_policy_count, c.policy_count, c.life_policy_count, c.claim_count, c.document_count,
  c.last_activity_date, c.first_policy_date, c.last_policy_end_date, c.created_date, c.birth_date,
  c.phone_mobile, c.phone_mobile2, c.phone_home, c.phone_work, c.fax, c.email,
  c.address, c.city, c.zip, c.mail_name, c.mail_address, c.mail_city, c.mail_zip,
  c.profession, c.workplace, c.agent_code, a.name AS agent_name, c.is_vip, c.is_deleted, c.source, c.remarks,
  (SELECT string_agg(coalesce(p.product_name,'ענף '||p.branch_code) || ' / ' || coalesce(co.name,'') || ' #' || p.policy_number || ' (עד ' || coalesce(p.end_date::text,'?') || ')', '; ')
     FROM policies p LEFT JOIN companies co ON co.code=p.company_code WHERE p.lak_num=c.lak_num AND p.status='active') AS active_policies`;

export async function customerRows(f: CustomerFilters) {
  const { sql, params } = buildWhere(f);
  return q(`SELECT ${CUSTOMER_COLS} FROM customers c LEFT JOIN agents a ON a.code=c.agent_code ${sql} ORDER BY c.lak_num`, params);
}

export async function policyRows(f: CustomerFilters) {
  const { sql, params } = buildWhere(f);
  return q(`SELECT p.id AS policy_id, p.lak_num AS customer_number, c.full_name AS customer_name, c.id_number AS customer_id_number,
      p.policy_key, p.product_type, p.subtype, p.company_code, co.name AS company_name, p.branch_code, p.product_name, p.policy_number, p.status,
      (p.renewed_by IS NOT NULL) AS renewed,
      p.start_date, p.end_date, p.endorsement_count, p.premium_total, p.sum_insured, p.car_number,
      p.agent_code, a.name AS agent_name, p.insured_name, p.insured_id_number, p.insured_address, p.insured_city
    FROM policies p JOIN customers c ON c.lak_num=p.lak_num LEFT JOIN companies co ON co.code=p.company_code
    LEFT JOIN agents a ON a.code=p.agent_code ${sql} ORDER BY p.lak_num, p.end_date DESC NULLS LAST`, params);
}

export async function lifePolicyRows(f: CustomerFilters) {
  const { sql, params } = buildWhere(f);
  return q(`SELECT l.id AS life_policy_id, l.policy_key, l.lak_num AS customer_number, c.full_name AS customer_name, c.id_number AS customer_id_number,
      l.product_type, l.subtype, l.company_code, co.name AS company_name, l.policy_number, l.title, l.employer_paid, l.employer_code,
      m.name AS employer_name, l.start_date, l.expected_end_date, l.premium_total, l.sum_insured_total, l.coverage_count,
      l.status, pc.note AS check_note, pc.checked_at, pc.checked_by, l.revidim_status,
      (SELECT string_agg(coalesce(cv.plan_name, cv.product_name, '?'), '; ' ORDER BY cv.line_no) FROM life_coverages cv WHERE cv.life_policy_id = l.id) AS coverages
    FROM life_policies l JOIN customers c ON c.lak_num=l.lak_num LEFT JOIN companies co ON co.code=l.company_code
    LEFT JOIN employers m ON m.code=l.employer_code LEFT JOIN policy_checks pc ON pc.policy_key=l.policy_key
    ${sql} ORDER BY l.lak_num, l.start_date`, params);
}

export async function claimRows(f: CustomerFilters) {
  const { sql, params } = buildWhere(f);
  return q(`SELECT cl.id AS claim_id, cl.lak_num AS customer_number, c.full_name AS customer_name, cl.claim_number, cl.company_claim,
      cl.company_code, co.name AS company_name, cl.policy_number, cl.car_number, cl.event_date, cl.open_date, cl.amount,
      cl.claim_type, cl.status_code, st.label AS status_label, cl.close_mode, cl.garage, cl.appraiser, cl.description
    FROM claims cl JOIN customers c ON c.lak_num=cl.lak_num LEFT JOIN companies co ON co.code=cl.company_code
    LEFT JOIN code_labels st ON st.kind = 83 AND st.code = cl.status_code ${sql} ${sql ? 'AND' : 'WHERE'} NOT cl.is_deleted ORDER BY cl.lak_num, cl.open_date`, params);
}

export async function documentRows(f: CustomerFilters, baseUrl = '') {
  const { sql, params } = buildWhere(f);
  return q(`SELECT d.id AS document_id, d.lak_num AS customer_number, c.full_name AS customer_name, d.doc_date, d.description,
      d.policy_number, d.policy_key AS linked_policy_key, d.link_source, d.claim_number, d.doc_type, d.file_path AS source_file,
      CASE WHEN d.file_path IS NOT NULL THEN '${baseUrl}/api/documents/' || d.id END AS url
    FROM documents d JOIN customers c ON c.lak_num=d.lak_num ${sql} ${sql ? 'AND' : 'WHERE'} NOT d.is_deleted
    ORDER BY d.lak_num, d.doc_date`, params);
}

export async function noteRows(f: CustomerFilters) {
  const { sql, params } = buildWhere(f);
  return q(`SELECT n.id AS note_id, n.lak_num AS customer_number, c.full_name AS customer_name, n.note_date, n.written_date,
      n.policy_number, n.text, n.user_code, u.label AS user_name, n.is_done
    FROM notes n JOIN customers c ON c.lak_num=n.lak_num LEFT JOIN code_labels u ON u.kind = 28 AND u.code = n.user_code ${sql} ${sql ? 'AND' : 'WHERE'} NOT n.is_deleted
    ORDER BY n.lak_num, n.note_date`, params);
}

export async function communicationRows(f: CustomerFilters) {
  const { sql, params } = buildWhere(f);
  return q(`SELECT m.id AS communication_id, m.lak_num AS customer_number, c.full_name AS customer_name, m.channel, m.sent_date,
      m.subject, m.sender, m.recipient, m.policy_number, m.claim_number, m.attachment, m.body, m.remarks
    FROM communications m JOIN customers c ON c.lak_num=m.lak_num ${sql} ${sql ? 'AND' : 'WHERE'} NOT m.is_deleted
    ORDER BY m.lak_num, m.sent_date`, params);
}

export const TABLES = { customers: customerRows, policies: policyRows, life_policies: lifePolicyRows, claims: claimRows,
  documents: documentRows, notes: noteRows, communications: communicationRows } as const;
export type TableName = keyof typeof TABLES;

function cell(v: unknown): string {
  if (v == null) return '';
  const s = typeof v === 'object' ? JSON.stringify(v) : String(v);
  return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

/** CSV with UTF-8 BOM so Excel opens Hebrew correctly. */
export function toCsv(rows: Record<string, unknown>[]): string {
  if (!rows.length) return '\uFEFF';
  const cols = Object.keys(rows[0]);
  return '\uFEFF' + [cols.join(','), ...rows.map((r) => cols.map((c) => cell(r[c])).join(','))].join('\r\n') + '\r\n';
}

export async function toWorkbook(f: CustomerFilters, baseUrl = ''): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'revidim-app';
  const sheets: [string, Record<string, unknown>[]][] = [
    ['Customers', await customerRows(f)], ['Policies', await policyRows(f)], ['Life policies', await lifePolicyRows(f)],
    ['Claims', await claimRows(f)], ['Notes', await noteRows(f)], ['Documents', await documentRows(f, baseUrl)],
    ['Emails & faxes', await communicationRows(f)],
  ];
  for (const [name, rows] of sheets) {
    const ws = wb.addWorksheet(name, { views: [{ rightToLeft: true, state: 'frozen', ySplit: 1 }] });
    const cols = rows[0] ? Object.keys(rows[0]) : [];
    ws.columns = cols.map((c) => ({ header: c, key: c, width: Math.min(40, Math.max(12, c.length + 2)) }));
    ws.getRow(1).font = { bold: true };
    for (const r of rows) ws.addRow(r);
    if (cols.length) ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: cols.length } };
  }
  return Buffer.from(await wb.xlsx.writeBuffer());
}

export function filtersFromSearch(sp: URLSearchParams): CustomerFilters {
  return { q: sp.get('q') ?? undefined, status: sp.get('status') ?? undefined, company: sp.get('company') ?? undefined,
    reason: sp.get('reason') ?? undefined, type: sp.get('type') ?? undefined, activeType: sp.get('activeType') ?? undefined,
    subtype: sp.get('subtype') ?? undefined,
    activeSince: sp.get('activeSince') ?? undefined, includeDeleted: sp.get('includeDeleted') === '1' };
}
