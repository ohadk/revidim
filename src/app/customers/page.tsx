import Link from 'next/link';
import { listCustomers } from '../../lib/customers';
import { q } from '../../lib/db';
import { CUSTOMER_STATUS, STATUS_REASON, PRODUCT_TYPES, SUBTYPES, subtypeLabel, fmtDate, initials, type ProductType } from '../../lib/labels';
import AutoForm from '../../components/AutoForm';
import ProductChips from '../../components/ProductChips';

export const dynamic = 'force-dynamic';
type SP = Record<string, string | undefined>;

function href(sp: SP, patch: SP) {
  const u = new URLSearchParams();
  for (const [k, v] of Object.entries({ ...sp, ...patch })) if (v) u.set(k, v);
  return `/customers${u.toString() ? '?' + u : ''}`;
}
const yearsAgo = (y: number) => new Date(Date.now() - y * 365.25 * 864e5).toISOString().slice(0, 10);

export default async function CustomersPage({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  const filters = { q: sp.q, status: sp.status, reason: sp.reason, type: sp.type, activeType: sp.activeOnly ? (sp.type || 'elementary,life,pension') : undefined, subtype: sp.subtype,
    company: sp.company, activeSince: sp.since ? yearsAgo(Number(sp.since)) : undefined, includeDeleted: sp.deleted === '1' };
  const baseNoStatus = { ...filters, status: undefined, reason: undefined };
  const { buildWhere } = await import('../../lib/customers');
  const w = buildWhere(baseNoStatus);
  const [res, counts, companies] = await Promise.all([
    listCustomers(filters, { page: Number(sp.page ?? 1), pageSize: 50, sort: sp.sort }),
    q<{ status: string; n: number }>(`SELECT c.status, count(*)::int n FROM customers c ${w.sql} GROUP BY 1`, w.params),
    q<{ code: number; name: string; n: number }>(`SELECT co.code, co.name, count(DISTINCT x.lak_num)::int n FROM companies co JOIN (
        SELECT company_code, lak_num FROM policies WHERE status <> 'deleted' UNION ALL SELECT company_code, lak_num FROM life_policies) x
        ON x.company_code = co.code GROUP BY 1,2 ORDER BY 3 DESC`),
  ]);
  const cnt = Object.fromEntries(counts.map((r) => [r.status, r.n]));
  const all = counts.reduce((s, r) => s + r.n, 0);
  const types = (sp.type ?? '').split(',').filter(Boolean);
  const pages = Math.max(1, Math.ceil(res.total / res.pageSize));
  const exportQs = new URLSearchParams(Object.entries(filters).filter(([, v]) => v != null && v !== false && v !== '').map(([k, v]) => [k, v === true ? '1' : String(v)])).toString();
  const subtypeOptions = Object.entries(SUBTYPES).filter(([, s]) => !types.length || types.includes(s.type));

  return (
    <>
      <div className="page-head">
        <div><h1>לקוחות</h1><p>{res.total.toLocaleString('he-IL')} לקוחות תואמים{sp.q ? ` לחיפוש “${sp.q}”` : ''}</p></div>
        <div className="row">
          <a className="btn ghost sm" href={`/api/export/workbook?${exportQs}`}>⇩ Excel</a>
          <a className="btn ghost sm" href={`/api/export/customers?${exportQs}`}>⇩ CSV לקוחות</a>
          <a className="btn ghost sm" href={`/api/export/dump?${exportQs}`}>⇩ JSON מלא</a>
        </div>
      </div>

      <AutoForm action="/customers" className="card filters">
        <div className="filters-row">
          <input className="search-input" type="search" name="q" defaultValue={sp.q} placeholder="חיפוש: שם, ת.ז, טלפון, מס' לקוח / פוליסה / רכב — Enter לחיפוש" />
          <div className="seg" role="radiogroup" aria-label="סטטוס לקוח">
            {[['', 'הכל', all], ['active', 'פעיל', cnt.active], ['needs_check', 'לבדיקה', cnt.needs_check], ['inactive', 'לא פעיל', cnt.inactive]].map(([v, l, c]) => (
              <label key={String(v)}><input type="radio" name="status" value={String(v)} defaultChecked={(sp.status ?? '') === v} />
                <span>{l} <em>{Number(c ?? 0).toLocaleString('he-IL')}</em></span></label>))}
          </div>
        </div>
        <div className="filters-row">
          <span className="muted small">סוג ביטוח:</span>
          {(Object.keys(PRODUCT_TYPES) as ProductType[]).map((t) => (
            <label key={t} className={`toggle-chip t-${t}`}><input type="checkbox" name="type" value={t} defaultChecked={types.includes(t)} />
              <span><span className="typedot" />{PRODUCT_TYPES[t].he}</span></label>))}
          <label className="checkbox" title="רק לקוחות שיש להם מוצר פעיל מהסוג שנבחר">
            <input type="checkbox" name="activeOnly" value="1" defaultChecked={sp.activeOnly === '1'} /> רק מוצרים פעילים</label>
          <span className="vr" />
          <label className="field">מוצר
            <select name="subtype" defaultValue={sp.subtype ?? ''}><option value="">הכל</option>
              {(Object.keys(PRODUCT_TYPES) as ProductType[]).map((t) => (
                <optgroup key={t} label={PRODUCT_TYPES[t].he}>
                  {subtypeOptions.filter(([, s]) => s.type === t).map(([k]) => <option key={k} value={k}>{subtypeLabel(k, t)}</option>)}
                </optgroup>))}
            </select></label>
          <label className="field">חברה
            <select name="company" defaultValue={sp.company ?? ''}><option value="">הכל</option>
              {companies.map((c) => <option key={c.code} value={c.code}>{c.name} ({c.n.toLocaleString('he-IL')})</option>)}</select></label>
          <label className="field">פעילות אחרונה
            <select name="since" defaultValue={sp.since ?? ''}><option value="">כל הזמנים</option>
              <option value="1">בשנה האחרונה</option><option value="3">ב-3 שנים</option><option value="5">ב-5 שנים</option><option value="10">ב-10 שנים</option></select></label>
          <label className="field">מיון
            <select name="sort" defaultValue={sp.sort ?? 'activity'}><option value="activity">פעילות אחרונה</option><option value="name">שם</option>
              <option value="products">מוצרים פעילים</option><option value="lak">מס' לקוח</option></select></label>
          <label className="checkbox"><input type="checkbox" name="deleted" value="1" defaultChecked={sp.deleted === '1'} /> כולל מבוטלים ברבידים</label>
        </div>
        {sp.status === 'inactive' && (
          <div className="filters-row">
            <span className="muted small">סיבה:</span>
            <label className="field"><select name="reason" defaultValue={sp.reason ?? ''}><option value="">כל הסיבות</option>
              {['expired', 'cancelled', 'life_ended', 'quote', 'no_policies'].map((r) => <option key={r} value={r}>{STATUS_REASON[r]}</option>)}</select></label>
          </div>
        )}
        <input type="hidden" name="page" value="" />
      </AutoForm>

      <div className="card">
        <div className="table-wrap">
          <table>
            <thead><tr><th>לקוח</th><th>טלפון</th><th>סטטוס</th><th>מוצרים</th><th className="num">מסמכים</th><th>פעילות אחרונה</th></tr></thead>
            <tbody>
              {res.rows.map((c: any) => {
                const st = CUSTOMER_STATUS[c.status] ?? CUSTOMER_STATUS.inactive;
                return (
                  <tr key={c.lak_num}>
                    <td><Link href={`/customers/${c.lak_num}`} className="name-cell"><span className="avatar sm">{initials(c.full_name)}</span>
                      <span><b>{c.full_name ?? '(ללא שם)'}</b>{c.is_deleted && <span className="pill tone-red" style={{ marginInlineStart: 6 }}>מבוטל</span>}
                        <small>מס' {c.lak_num}{c.id_number ? ` · ת.ז ${c.id_number}` : ''}{c.city ? ` · ${c.city}` : ''}</small></span></Link></td>
                    <td>{c.phone ? <a className="ltr" href={`tel:${c.phone}`}>{c.phone}</a> : <span className="muted">—</span>}</td>
                    <td><span className={`pill pill-${c.status}`} title={st.hint}>{st.he}</span>
                      <div className="muted small" style={{ marginTop: 2 }}>{STATUS_REASON[c.status_reason] ?? ''}</div></td>
                    <td style={{ maxWidth: 420 }}><ProductChips products={c.products} /></td>
                    <td className="num">{c.document_count || <span className="muted">—</span>}</td>
                    <td className="num">{fmtDate(c.last_activity_date)}</td>
                  </tr>);
              })}
              {!res.rows.length && <tr><td colSpan={6}><div className="empty-state">לא נמצאו לקוחות. <Link href="/customers">ניקוי סינון</Link></div></td></tr>}
            </tbody>
          </table>
        </div>
        <div className="pager">
          <span>עמוד {res.page.toLocaleString('he-IL')} מתוך {pages.toLocaleString('he-IL')} · {res.total.toLocaleString('he-IL')} לקוחות</span>
          <span className="row">
            {res.page > 1 && <Link className="btn ghost sm" href={href(sp, { page: String(res.page - 1) })}>→ הקודם</Link>}
            {res.page < pages && <Link className="btn ghost sm" href={href(sp, { page: String(res.page + 1) })}>הבא ←</Link>}
          </span>
        </div>
      </div>
    </>
  );
}
