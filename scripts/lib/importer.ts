// Revidim (read-only) → Postgres import, shared by `npm run import` (Mac) and the Windows sync agent (PGlite).
// Safe to re-run: truncates and reloads all imported tables; policy_checks / document_ocr / document_uploads are kept.
import { readdirSync, statSync } from 'node:fs';
import { join, relative, basename, extname, sep } from 'node:path';
import { readDbf, openSmt, readMemo, str, num, int, code, bool, date, compactRaw, type DbfRecord } from './dbf.ts';
import { classifyElementary, classifyLifeLine, classifyLifePolicy } from './classify.ts';

export type Queryable = { query: (sql: string, params?: unknown[]) => Promise<{ rows: any[] }> };

/** Read the Revidim folder at `ROOT` and (re)load every imported table through `client`. Returns import stats. */
export async function runImport(client: Queryable, ROOT: string, log: (...a: unknown[]) => void = console.log) {
const DB = join(ROOT, 'rtwinba', 'db1'); // live database folder (db1.1 / DB0 / "Copy of db1" are old backups)
const TODAY = new Date().toISOString().slice(0, 10);
const stats: Record<string, number | string> = {};

function load(file: string): DbfRecord[] {
  const t = Date.now();
  const { records } = readDbf(join(DB, file));
  log(`  read ${file}: ${records.length} rows (${Date.now() - t}ms)`);
  return records;
}

async function insertMany(table: string, cols: string[], rows: unknown[][], returning?: string) {
  const out: any[] = [];
  const batch = Math.max(1, Math.floor(60000 / cols.length));
  for (let i = 0; i < rows.length; i += batch) {
    const chunk = rows.slice(i, i + batch);
    const params: unknown[] = [];
    const tuples = chunk.map((r) => '(' + r.map((v) => { params.push(v); return '$' + params.length; }).join(',') + ')');
    const sql = `INSERT INTO ${table} (${cols.join(',')}) VALUES ${tuples.join(',')}` + (returning ? ` RETURNING ${returning}` : '');
    const res = await client.query(sql, params);
    out.push(...res.rows);
  }
  stats[table] = (Number(stats[table]) || 0) + rows.length;
  return out;
}

const joinText = (...parts: (string | undefined)[]) => parts.map((p) => str(p)).filter(Boolean).join('\n') || null;

// ---------------------------------------------------------------- file index
function walk(dir: string, onFile: (p: string) => void) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) walk(p, onFile);
    else if (e.isFile()) onFile(p);
  }
}

function buildFileIndex() {
  const byStem = new Map<string, string>();
  const wordDocs: { stem: string; path: string }[] = [];
  walk(join(ROOT, 'rtpic'), (p) => {
    const stem = basename(p, extname(p)).toLowerCase();
    if (!byStem.has(stem)) byStem.set(stem, p);
  });
  walk(join(ROOT, 'rtwinba', 'word'), (p) => {
    wordDocs.push({ stem: basename(p, extname(p)).toLowerCase(), path: p });
  });
  log(`  indexed ${byStem.size} scanned files, ${wordDocs.length} word docs`);
  return (key: string): string | null => {
    const k = key.trim().toLowerCase();
    if (!k) return null;
    const hit = byStem.get(k);
    if (hit) return hit;
    // non-numeric keys are Word file names truncated to 30 chars
    if (!/^\d+$/.test(k)) {
      const w = wordDocs.find((d) => d.stem === k) ?? wordDocs.find((d) => d.stem.startsWith(k));
      if (w) return w.path;
    }
    return null;
  };
}

// ---------------------------------------------------------------- import

  const run = await client.query('INSERT INTO import_runs DEFAULT VALUES RETURNING id');
  log('Importing from', DB);

  await client.query('BEGIN');
  await client.query(`TRUNCATE companies, products, life_products, agents, employers, customers, policies,
    policy_endorsements, life_coverages, life_policies, documents, claims, notes, communications, contacts, activity_log, code_labels
    RESTART IDENTITY`); // policy_checks is intentionally kept

  // ---- code labels (ftexts): users, claim status, note topics, task status, document types
  {
    const seen = new Set<string>();
    const rows = load('ftexts.DBF').filter((r) => !r.deleted && [28, 29, 30, 51, 83].includes(int(r.values.KIND) ?? -1) && str(r.values.NAME))
      .filter((r) => { const k = `${int(r.values.KIND)}:${int(r.values.KOD1)}`; return !seen.has(k) && !!seen.add(k); });
    await insertMany('code_labels', ['kind', 'code', 'label'], rows.map((r) => [int(r.values.KIND), int(r.values.KOD1) ?? 0, r.values.NAME]));
  }

  // ---- lookups
  const companies = new Map<number, string>();
  {
    const rows = load('Fhevrot.dbf').filter((r) => !r.deleted && code(r.values.KOD));
    const seen = new Set<number>();
    await insertMany('companies', ['code', 'name', 'is_elementary', 'is_life', 'is_quote', 'raw'],
      rows.filter((r) => !seen.has(code(r.values.KOD)!) && seen.add(code(r.values.KOD)!)).map((r) => {
        const c = code(r.values.KOD)!; companies.set(c, r.values.NAME);
        return [c, r.values.NAME, bool(r.values.ELEMENTARY), bool(r.values.LIFE), c === 99, compactRaw(r.values)];
      }));
  }
  const products = new Map<string, string>();
  const productGroup = new Map<string, number | null>();
  {
    const rows = load('fpolname.dbf').filter((r) => !r.deleted);
    for (const r of rows) {
      const k = `${int(r.values.KOD_HEVRA)}:${int(r.values.KOD_ANAF)}`;
      if (!products.has(k) && str(r.values.NAME)) { products.set(k, r.values.NAME); productGroup.set(k, int(r.values.FANF_KVUZ)); }
    }
    await insertMany('products', ['company_code', 'branch_code', 'name'],
      [...products].map(([k, n]) => [...k.split(':').map(Number), n]));
  }
  const lifeProducts = new Map<string, string>();
  const lifeGroup = new Map<string, number | null>();
  {
    for (const r of load('RTWLFANF.DBF').filter((r) => !r.deleted)) {
      const k = `${int(r.values.KOD_HEVRA)}:${int(r.values.KOD_ANAF)}`;
      if (!lifeProducts.has(k) && str(r.values.NAME)) { lifeProducts.set(k, r.values.NAME); lifeGroup.set(k, int(r.values.FANF_KVUZ)); }
    }
    await insertMany('life_products', ['company_code', 'branch_code', 'name'],
      [...lifeProducts].map(([k, n]) => [...k.split(':').map(Number), n]));
  }
  {
    // FSOHNIM has re-used codes: prefer the live (non-deleted) row
    const agents = new Map<number, DbfRecord>();
    for (const r of load('FSOHNIM.dbf')) {
      const c = int(r.values.KOD); if (c == null) continue;
      if (!agents.has(c) || (agents.get(c)!.deleted && !r.deleted)) agents.set(c, r);
    }
    await insertMany('agents', ['code', 'name', 'phone', 'email', 'is_deleted', 'raw'],
      [...agents].map(([c, r]) => [c, joinText(r.values.LAST_NAME, r.values.FIRST_NAME)?.replace('\n', ' '),
        str(r.values.PHONE), str(r.values.EMAIL), r.deleted, compactRaw(r.values)]));
  }
  {
    const seen = new Set<number>();
    const rows = load('lfmifal.DBF').filter((r) => !r.deleted && int(r.values.MIFAL_KOD) && !seen.has(int(r.values.MIFAL_KOD)!) && seen.add(int(r.values.MIFAL_KOD)!));
    await insertMany('employers', ['code', 'name', 'address', 'phone'],
      rows.map((r) => [int(r.values.MIFAL_KOD), str(r.values.MIFAL_NAME), str(r.values.MIFAL_ADR), str(r.values.MIFAL_PHN)]));
  }

  // ---- customers (NETULAK). Duplicated LAK_NUMs: keep the live row with the latest DATECREATE.
  const custRows = new Map<number, DbfRecord>();
  for (const r of load('NETULAK.DBF')) {
    const lak = int(r.values.LAK_NUM); if (!lak) continue;
    const prev = custRows.get(lak);
    if (!prev) { custRows.set(lak, r); continue; }
    stats.duplicate_customer_numbers = (Number(stats.duplicate_customer_numbers) || 0) + 1;
    const better = (prev.deleted && !r.deleted) || (prev.deleted === r.deleted && (r.values.DATECREATE ?? '') > (prev.values.DATECREATE ?? ''));
    if (better) custRows.set(lak, r);
  }
  const customerRow = (lak: number, r: DbfRecord) => {
    const v = r.values;
    const kids = [1, 2, 3, 4, 5, 6, 7, 8].map((i) => ({ name: str(v['KID' + i]), id: code(v['KIDID' + i]), birth: date(v['BIRTH' + i]) }))
      .filter((k) => k.name || k.id);
    const banks = [1, 2, 3].map((i) => ({ bank: code(v['KOD_BANK' + i]), bank_name: str(v['BANK_NAME' + i]), branch: code(v['MIS_SNIF' + i]),
      account: str(v['ACOUNT' + i]), company: str(v['COMPANY' + i]) })).filter((b) => b.account);
    const spouse = str(v.COUPLE) || code(v.COUPLE_ID)
      ? { name: str(v.COUPLE), id_number: code(v.COUPLE_ID), birth_date: date(v.CPL_BIRTH), profession: str(v.CPL_PROF),
          workplace: str(v.CPL_WORK), customer_number: code(v.COUPLE_LAK) ?? code(v.CLP_LAKNUM), license: code(v.CPL_LIC) } : null;
    const license = code(v.DRIVE_LIC) ? { number: code(v.DRIVE_LIC), date: date(v.DATE_LIC), type: code(v.SUG_LIC) } : null;
    const first = str(v.FIRST_NAME), last = str(v.LAST_NAME);
    return [lak, str(v.ID_NUM) && v.ID_NUM !== '0' ? v.ID_NUM : null, first, last, [last, first].filter(Boolean).join(' ') || null,
      int(v.SUG_LAK), (int(v.LAK_VIP) ?? 0) > 0, date(v.BIRTH_DATE), date(v.DATECREATE), str(v.PROFESSION),
      str(v.ADRESS), str(v.CITY), code(v.ZIP_CODE)?.toString() ?? null,
      str(v.LTR_NAME), str(v.LTR_ADR), str(v.LTR_CITY), code(v.LTR_ZIP)?.toString() ?? null,
      str(v.PHONE_HOME), str(v.PHONE_HOM2), str(v.PHONE_WORK), str(v.PHONE_WOR2), str(v.PHONE_PELE), str(v.PHONE_PEL2), str(v.PHONE_PEL3),
      str(v.PHONE_FAX), str(v.EMAIL), str(v.SITEI), str(v.WORK_NAME), str(v.ADDR_WORK), code(v.KOD_SOHEN),
      joinText(v.HEAROT1, v.HEAROT2, v.HEAROT3, v.HEAROT4),
      spouse ? JSON.stringify(spouse) : null, kids.length ? JSON.stringify(kids) : null,
      banks.length ? JSON.stringify(banks) : null, license ? JSON.stringify(license) : null,
      r.deleted || v.DELETED === 'T', 'netulak', compactRaw(v)];
  };
  const CUST_COLS = ['lak_num', 'id_number', 'first_name', 'last_name', 'full_name', 'customer_type', 'is_vip', 'birth_date', 'created_date',
    'profession', 'address', 'city', 'zip', 'mail_name', 'mail_address', 'mail_city', 'mail_zip', 'phone_home', 'phone_home2', 'phone_work',
    'phone_work2', 'phone_mobile', 'phone_mobile2', 'phone_mobile3', 'fax', 'email', 'website', 'workplace', 'work_address', 'agent_code',
    'remarks', 'spouse', 'children', 'bank_accounts', 'driving_license', 'is_deleted', 'source', 'raw'];
  await insertMany('customers', CUST_COLS, [...custRows].map(([lak, r]) => customerRow(lak, r)));

  // ---- general policies (fpolisot): group endorsement rows by (company, policy#, customer)
  const polRows = load('fpolisot.dbf');
  const groups = new Map<string, DbfRecord[]>();
  for (const r of polRows) {
    const v = r.values;
    const k = `${int(v.KOD_HEVRA) ?? 0}|${v.POLCAT}|${int(v.LAK_NUM) ?? 0}`;
    (groups.get(k) ?? groups.set(k, []).get(k)!).push(r);
  }
  // customers that have policies but are missing from NETULAK → rebuild a minimal customer from the policy row
  const orphans = new Map<number, DbfRecord>();
  for (const rs of groups.values()) {
    const lak = int(rs[0].values.LAK_NUM);
    if (lak && !custRows.has(lak) && !orphans.has(lak)) orphans.set(lak, rs[rs.length - 1]);
  }
  await insertMany('customers', ['lak_num', 'id_number', 'first_name', 'last_name', 'full_name', 'address', 'city', 'zip', 'source', 'raw'],
    [...orphans].map(([lak, r]) => [lak, str(r.values.ID_NUM) && r.values.ID_NUM !== '0' ? r.values.ID_NUM : null,
      str(r.values.FIRST), str(r.values.LAST), [str(r.values.LAST), str(r.values.FIRST)].filter(Boolean).join(' ') || null,
      str(r.values.ADRESS), str(r.values.CITY), code(r.values.ZIPCODE)?.toString() ?? null, 'policy_only', null]));
  stats.customers_rebuilt_from_policies = orphans.size;

  const polInserts: unknown[][] = [];
  const endorsementsByPolicy: DbfRecord[][] = [];
  for (const rs of groups.values()) {
    const live = rs.filter((r) => !r.deleted); // '*' = physically deleted in DBF
    const use = live.length ? live : rs;
    use.sort((a, b) => (int(a.values.TOSEFET) ?? 0) - (int(b.values.TOSEFET) ?? 0));
    const last = use[use.length - 1].values;
    const comp = int(last.KOD_HEVRA) ?? 0, branch = int(last.KOD_ANAF);
    const starts = use.map((r) => date(r.values.DSTART)).filter(Boolean) as string[];
    const ends = use.map((r) => date(r.values.DATEND)).filter(Boolean) as string[];
    const end = ends.sort().at(-1) ?? null;
    let status: string;
    if (!live.length || use.every((r) => r.values.DELETED === 'T')) status = 'deleted';
    else if (comp === 99) status = 'quote';
    else if (last.TOS_BITUL === 'T') status = 'cancelled';
    else if (end && end >= TODAY) status = 'active';
    else status = 'expired';
    const premium = use.reduce((s, r) => s + (num(r.values.ALL_DAMIM) ?? 0), 0);
    const pname = products.get(`${comp}:${branch}`) ?? null;
    const cls = classifyElementary(pname, productGroup.get(`${comp}:${branch}`) ?? null);
    polInserts.push([`E:${comp}:${last.POLCAT}:${int(last.LAK_NUM) ?? 0}`, cls.type, cls.subtype, int(last.LAK_NUM) ?? 0, comp, last.POLCAT, branch,
      products.get(`${comp}:${branch}`) ?? null, starts.sort()[0] ?? null, end, status, rs.length, premium.toFixed(2),
      num(last.SHUM) || null, code(last.FCAR_NUM)?.toString() ?? null, code(last.KOD_SOHEN),
      [str(last.LAST), str(last.FIRST)].filter(Boolean).join(' ') || null, str(last.ID_NUM) && last.ID_NUM !== '0' ? last.ID_NUM : null,
      str(last.ADRESS), str(last.CITY)]);
    endorsementsByPolicy.push(rs);
  }
  const polIds = await insertMany('policies', ['policy_key', 'product_type', 'subtype', 'lak_num', 'company_code', 'policy_number', 'branch_code', 'product_name', 'start_date',
    'end_date', 'status', 'endorsement_count', 'premium_total', 'sum_insured', 'car_number', 'agent_code', 'insured_name',
    'insured_id_number', 'insured_address', 'insured_city'], polInserts, 'id');
  const endRows: unknown[][] = [];
  endorsementsByPolicy.forEach((rs, i) => rs.forEach((r) => endRows.push([polIds[i].id, int(r.values.TOSEFET), date(r.values.DSTART),
    date(r.values.DATEND), bool(r.values.TOS_BITUL), bool(r.values.HIDUSH), r.deleted || r.values.DELETED === 'T',
    num(r.values.ALL_DAMIM), num(r.values.ALL_NETO), code(r.values.RT_NUM), compactRaw(r.values)])));
  await insertMany('policy_endorsements', ['policy_id', 'endorsement_no', 'start_date', 'end_date', 'is_cancellation', 'is_renewal',
    'is_deleted', 'premium', 'net_premium', 'rt_num', 'raw'], endRows);

  // ---- life / pension / health policies: rtwlfpol rows are coverage lines → group into policies
  {
    const birth = new Map<number, string | null>();
    for (const [lak, r] of custRows) birth.set(lak, date(r.values.BIRTH_DATE));
    const lgroups = new Map<string, DbfRecord[]>();
    for (const r of load('rtwlfpol.DBF')) {
      if (r.deleted || !int(r.values.LAK_NUM)) continue;
      const k = `L:${int(r.values.KOD_HEVRA) ?? 0}:${r.values.POLCAT}:${int(r.values.LAK_NUM)}`;
      (lgroups.get(k) ?? lgroups.set(k, []).get(k)!).push(r);
    }
    const lpRows: unknown[][] = [], covByPolicy: unknown[][][] = [];
    const addYears = (d: string, y: number) => `${String(+d.slice(0, 4) + y).padStart(4, '0')}${d.slice(4)}`.replace(/-02-29$/, '-02-28');
    for (const [key, rs] of lgroups) {
      rs.sort((a, b) => (int(a.values.LINE) ?? 0) - (int(b.values.LINE) ?? 0));
      const lines = rs.map((r) => {
        const v = r.values, comp = int(v.KOD_HEVRA) ?? 0, br = int(v.KOD_ANAF);
        const pname = lifeProducts.get(`${comp}:${br}`) ?? lifeProducts.get(`0:${br}`) ?? null;
        const grp = lifeGroup.get(`${comp}:${br}`) ?? lifeGroup.get(`0:${br}`) ?? null;
        return { r, pname, cls: classifyLifeLine([str(v.TAR_NAME), pname].filter(Boolean).join(' '), grp) };
      });
      const main = lines[0].r.values;
      const lak = int(main.LAK_NUM)!;
      const employerPaid = main.POL_KIND === '1';
      const cls = classifyLifePolicy(lines.map((l) => l.cls), employerPaid);
      const start = lines.map((l) => date(l.r.values.DSTART)).filter(Boolean).sort()[0] as string | undefined;
      // expected end: latest of (line start + duration years) / (birth + until-age)
      const ends: string[] = [];
      for (const { r } of lines) {
        const st = date(r.values.DSTART), dur = int(r.values.FLONG), upto = int(r.values.FUPTO), b = birth.get(lak);
        if (st && dur && dur > 0 && dur < 90) ends.push(addYears(st, dur));
        else if (b && upto && upto > 0 && upto < 120) ends.push(addYears(b, upto));
      }
      const expectedEnd = ends.sort().at(-1) ?? null;
      const sum = (f: string) => lines.reduce((s, l) => s + (num(l.r.values[f]) ?? 0), 0);
      lpRows.push([key, lak, int(main.KOD_HEVRA), str(main.POLCAT), cls.type, cls.subtype,
        str(main.TAR_NAME) ?? lines[0].pname, employerPaid, code(main.KOD_MIFAL), start ?? null, expectedEnd,
        sum('PREMYA').toFixed(2), sum('SHUM').toFixed(2), rs.length, int(main.STATUS1)]);
      covByPolicy.push(lines.map(({ r, pname, cls: c }) => [int(r.values.LINE), int(r.values.KOD_ANAF), pname, str(r.values.TAR_NAME),
        c.type, c.subtype, date(r.values.DSTART), num(r.values.PREMYA), num(r.values.SHUM), int(r.values.FLONG), int(r.values.FUPTO),
        int(r.values.STATUS1), compactRaw(r.values)]));
    }
    const ids = await insertMany('life_policies', ['policy_key', 'lak_num', 'company_code', 'policy_number', 'product_type', 'subtype',
      'title', 'employer_paid', 'employer_code', 'start_date', 'expected_end_date', 'premium_total', 'sum_insured_total', 'coverage_count',
      'revidim_status'], lpRows, 'id');
    const cov: unknown[][] = [];
    covByPolicy.forEach((ls, i) => ls.forEach((l) => cov.push([ids[i].id, ...l])));
    await insertMany('life_coverages', ['life_policy_id', 'line_no', 'branch_code', 'product_name', 'plan_name', 'product_type', 'subtype',
      'start_date', 'premium', 'sum_insured', 'duration_years', 'until_age', 'status_code', 'raw'], cov);
  }

  // ---- documents
  log('  indexing document files (rtpic, word)...');
  const resolve = buildFileIndex();
  let missing = 0;
  await insertMany('documents', ['rt_num', 'file_key', 'lak_num', 'policy_number', 'claim_number', 'description', 'doc_date', 'doc_type',
    'source', 'file_path', 'file_size', 'is_deleted', 'raw'],
    load('rtwpic.dbf').map((r) => {
      const v = r.values;
      const p = resolve(v.F_INDEX);
      if (!p && !r.deleted) missing++;
      return [code(v.RT_NUM), str(v.F_INDEX), code(v.LAK_NUM), str(v.POLCAT), code(v.TVI_NUM), joinText(v.REM1, v.REM2),
        date(v.F_DATE), int(v.SUG), int(v.SOURCE), p ? relative(ROOT, p).split(sep).join('/') : null, p ? statSync(p).size : null, r.deleted, compactRaw(v)];
    }));
  stats.documents_missing_file = missing;

  // ---- claims
  await insertMany('claims', ['lak_num', 'claim_number', 'company_claim', 'company_code', 'branch_code', 'policy_number', 'car_number',
    'event_date', 'open_date', 'send_date', 'amount', 'claim_type', 'status_code', 'close_mode', 'garage', 'appraiser', 'place', 'name',
    'description', 'is_deleted', 'raw'],
    load('tviot.dbf').map((r) => {
      const v = r.values;
      return [code(v.LAK_NUM), code(v.TVIA_NUM), str(v.HEVNUM), code(v.KOD_HEVRA), code(v.KOD_ANAF), str(v.POLCAT),
        code(v.CAR_N)?.toString() ?? null, date(v.REAL_DATE), date(v.OPEN_DATE), date(v.SEND_DATE), num(v.MONEY) || null,
        str(v.SUG_TVIA), int(v.STATUS), int(v.CLOSE_MODE), str(v.MOSAC), str(v.SHMAY), str(v.PLACE), str(v.NAME),
        joinText(v.REM1, v.REM2, v.REM3, v.REM4, v.REM5, v.REM6), r.deleted, compactRaw(v)];
    }));

  // ---- notes / tasks
  await insertMany('notes', ['lak_num', 'policy_number', 'claim_number', 'note_date', 'written_date', 'text', 'user_code', 'kind_code',
    'status_code', 'is_done', 'is_deleted', 'raw'],
    load('rtwmsg.dbf').map((r) => {
      const v = r.values;
      return [code(v.LAK_NUM), str(v.POLCAT), code(v.TVIA), date(v.FDATE), date(v.DATE_WRITE),
        joinText(v.FMELEL1, v.FMELEL2, v.FMELEL3, v.FMELEL4), code(v.USER), int(v.SUG), int(v.FSTATUS1), bool(v.DONE), r.deleted, compactRaw(v)];
    }));

  // ---- communications; message bodies come from the SIx .SMT memo files
  const commCols = ['channel', 'lak_num', 'sent_date', 'subject', 'sender', 'recipient', 'policy_number', 'claim_number', 'attachment',
    'body', 'remarks', 'is_deleted', 'raw'];
  const mailMemo = openSmt(join(DB, 'BOXMAILF.SMT'));
  const faxMemo = openSmt(join(DB, 'OUTFAX.SMT'));
  if (!mailMemo || !faxMemo) console.warn('  ! memo file missing: email/fax bodies will be empty');
  await insertMany('communications', commCols, load('BoxMailF.dbf').map((r) => {
    const v = r.values;
    return ['email', code(v.LAK_NUM), date(v.XDATE), str(v.SUBJECT), str(v.FROM), str(v.TO), str(v.POLCAT), code(v.TVI_NUM),
      null, readMemo(mailMemo, r.memos.TEXT), readMemo(mailMemo, r.memos.REMARKS), r.deleted, compactRaw({ ...v, TEXT: '', REMARKS: '' })];
  }));
  await insertMany('communications', commCols, load('OutFax.dbf').map((r) => {
    const v = r.values;
    return ['fax', code(v.LAK_NUM), date(v.DATE_SEND) ?? date(v.XDATE), str(v.SUBJECT), str(v.COMPNAME), str(v.SENDTO), str(v.POLCAT),
      code(v.TVI_NUM), str(v.FATTACH) ?? str(v.FPATH), readMemo(faxMemo, r.memos.TEXT), null, r.deleted, compactRaw({ ...v, TEXT: '' })];
  }));

  // ---- extra contacts
  await insertMany('contacts', ['lak_num', 'name', 'phone_home', 'phone_work', 'phone_mobile', 'phone_mobile2', 'fax', 'email', 'address',
    'city', 'remarks', 'is_deleted', 'raw'],
    load('rtwphone.DBF').map((r) => {
      const v = r.values;
      return [code(v.LAK_NUM), str(v.NAME), str(v.PHONE_HOME), str(v.PHONE_WORK), str(v.PHONE_PELE), str(v.PHONE_PEL2), str(v.PHONE_FAX),
        str(v.EMAIL), str(v.ADRESS), str(v.CITY), str(v.REM), r.deleted, compactRaw(v)];
    }));

  // ---- activity log
  await insertMany('activity_log', ['lak_num', 'op', 'at_date', 'at_time', 'user_id', 'machine', 'params'],
    load('activity.dbf').filter((r) => !r.deleted).map((r) => {
      const v = r.values;
      return [code(v.LAK_NUM), str(v.OPCODE), date(v.TIMESTAMP), str(v.ACTTIME), int(v.USERID), str(v.MACHINAME),
        [v.PARM1, v.PARM2, v.PARM3].map(str).filter(Boolean).join(' | ') || null];
    }));

  await client.query(`UPDATE documents d SET in_storage = true FROM document_uploads u
    WHERE u.file_path = d.file_path AND u.file_size IS NOT DISTINCT FROM d.file_size`);
  await client.query('SELECT link_documents()');
  // retention rule available but not used: all files are uploaded (run SELECT apply_retention(2) to keep old files at the agency) // documents → policies (Revidim number, description, OCR)

  // ---- renewals: a later policy of the same customer & sub-type that starts within 60 days of this one's end
  await client.query(`UPDATE policies p SET renewed_by = (
      SELECT n.id FROM policies n WHERE n.lak_num = p.lak_num AND n.subtype = p.subtype AND n.id <> p.id
        AND n.status NOT IN ('deleted','quote') AND n.start_date BETWEEN p.end_date - 60 AND p.end_date + 60
        AND n.end_date > p.end_date ORDER BY n.start_date LIMIT 1)
    WHERE p.end_date IS NOT NULL AND p.status <> 'deleted'`);

  // ---- computed customer fields
  log('  computing customer status / last activity...');
  await client.query(`
    WITH p AS (
      SELECT lak_num,
             count(*) FILTER (WHERE status <> 'deleted')               AS total,
             count(*) FILTER (WHERE status = 'active')                 AS active,
             count(*) FILTER (WHERE status = 'expired')                AS expired,
             count(*) FILTER (WHERE status = 'cancelled')              AS cancelled,
             count(*) FILTER (WHERE status = 'quote')                  AS quotes,
             min(start_date) FILTER (WHERE status <> 'deleted')        AS first_start,
             max(end_date)   FILTER (WHERE status NOT IN ('deleted','quote')) AS last_end
      FROM policies GROUP BY lak_num),
    e AS (SELECT p.lak_num, max(past(pe.start_date)) AS d FROM policy_endorsements pe JOIN policies p ON p.id = pe.policy_id GROUP BY p.lak_num),
    lf AS (SELECT lak_num, count(*) n, max(past(start_date)) d FROM life_policies GROUP BY lak_num),
    dc AS (SELECT lak_num, count(*) FILTER (WHERE NOT is_deleted) n, max(past(doc_date)) d FROM documents GROUP BY lak_num),
    cl AS (SELECT lak_num, count(*) FILTER (WHERE NOT is_deleted) n, greatest(max(past(open_date)), max(past(event_date))) d FROM claims GROUP BY lak_num),
    nt AS (SELECT lak_num, max(past(greatest(note_date, written_date))) d FROM notes GROUP BY lak_num),
    cm AS (SELECT lak_num, max(past(sent_date)) d FROM communications GROUP BY lak_num),
    ac AS (SELECT lak_num, max(past(at_date)) d FROM activity_log GROUP BY lak_num)
    UPDATE customers c SET
      policy_count        = coalesce(p.total, 0),
      active_policy_count = coalesce(p.active, 0),
      life_policy_count   = coalesce(lf.n, 0),
      document_count      = coalesce(dc.n, 0),
      claim_count         = coalesce(cl.n, 0),
      first_policy_date   = p.first_start,
      last_policy_end_date = p.last_end,
      -- only past dates count as activity (future = scheduled or corrupt dates like 2077)
      last_activity_date = greatest(past(c.created_date), e.d, lf.d, dc.d, cl.d, nt.d, cm.d, ac.d, past(p.last_end))
    FROM customers c2
      LEFT JOIN p  ON p.lak_num  = c2.lak_num  LEFT JOIN e  ON e.lak_num  = c2.lak_num
      LEFT JOIN lf ON lf.lak_num = c2.lak_num  LEFT JOIN dc ON dc.lak_num = c2.lak_num
      LEFT JOIN cl ON cl.lak_num = c2.lak_num  LEFT JOIN nt ON nt.lak_num = c2.lak_num
      LEFT JOIN cm ON cm.lak_num = c2.lak_num  LEFT JOIN ac ON ac.lak_num = c2.lak_num
    WHERE c.lak_num = c2.lak_num`);

  await client.query('SELECT refresh_customer_status(NULL)');
  const summary = await client.query(`SELECT status || ':' || status_reason AS status, count(*)::int n FROM customers GROUP BY 1 ORDER BY n DESC`);
  stats.customer_status = JSON.stringify(Object.fromEntries(summary.rows.map((r) => [r.status, r.n])));
  await client.query('UPDATE import_runs SET finished_at = now(), stats = $2 WHERE id = $1', [run.rows[0].id, stats]);
  await client.query('COMMIT');

  return stats;
}
