import Link from 'next/link';
import { getReviewQueue } from '../../lib/dashboard';
import { q } from '../../lib/db';
import { SUBTYPES, subtypeLabel, fmtDate, fmtMoney, PRODUCT_TYPES } from '../../lib/labels';
import AutoForm from '../../components/AutoForm';
import PolicyCheck from '../../components/PolicyCheck';
import { scanCounts } from '../../lib/scans';

export const dynamic = 'force-dynamic';
type SP = Record<string, string | undefined>;

export default async function ReviewPage({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  const scope = (['open', 'ended', 'checked'].includes(sp.scope ?? '') ? sp.scope : 'open') as 'open' | 'ended' | 'checked';
  const page = Math.max(1, Number(sp.page ?? 1));
  const scans = await scanCounts();
  const [res, [c]] = await Promise.all([
    getReviewQueue({ scope, type: sp.type, subtype: sp.subtype, page }),
    q<{ open: number; ended: number; checked: number; active: number }>(`SELECT
      count(*) FILTER (WHERE status='unknown' AND (expected_end_date IS NULL OR expected_end_date >= current_date))::int open,
      count(*) FILTER (WHERE status='unknown' AND expected_end_date < current_date)::int ended,
      count(*) FILTER (WHERE status<>'unknown')::int checked, count(*) FILTER (WHERE status='active')::int active
      FROM life_policies l WHERE EXISTS (SELECT 1 FROM customers c WHERE c.lak_num = l.lak_num AND NOT c.is_deleted)`),
  ]);
  const pages = Math.max(1, Math.ceil(res.total / res.pageSize));
  const link = (patch: SP) => { const u = new URLSearchParams(); for (const [k, v] of Object.entries({ ...sp, ...patch })) if (v) u.set(k, v); return `/review?${u}`; };
  const pct = Math.round((c.checked / Math.max(1, c.open + c.ended + c.checked)) * 100);

  return (
    <>
      <div className="page-head">
        <div><h1>בדיקת פוליסות חיים ופנסיה</h1>
          <p>ביטוחי חיים, בריאות, סיעוד, מנהלים ופנסיה אינם מתחדשים כל שנה, ומודול החיים ברבידים לא עודכן מאז 2010. בדקו כל פוליסה וסמנו אם היא עדיין פעילה.</p></div>
      </div>
      {scans.open > 0 && (
        <Link href="/review/scans" className="card card-pad scan-callout">
          <span style={{ fontSize: 26 }} aria-hidden>🗂️</span>
          <span><b>{scans.open.toLocaleString('he-IL')} סריקות ללא שיוך ללקוח</b>
            <span className="muted small" style={{ display: 'block' }}>{scans.suggested.toLocaleString('he-IL')} מהן עם הצעה אוטומטית למי הן שייכות — לשייך או למחוק</span></span>
          <span className="btn sm" style={{ marginInlineStart: 'auto' }}>לסריקות ←</span>
        </Link>)}
      <div className="card card-pad stack" style={{ gap: 8, marginBottom: 14 }}>
        <div className="row spread"><b>{pct}% נבדקו</b><span className="muted small">{c.checked} נבדקו · {c.active} אושרו פעילות · {c.open} ממתינות · {c.ended} שתקופתן כנראה הסתיימה</span></div>
        <div className="progress"><div style={{ width: `${pct}%` }} /></div>
      </div>
      <AutoForm action="/review" className="card filters">
        <div className="filters-row">
          <div className="seg" role="radiogroup" aria-label="תצוגה">
            <label><input type="radio" name="scope" value="open" defaultChecked={scope === 'open'} /><span>ממתינות לבדיקה <em>{c.open}</em></span></label>
            <label><input type="radio" name="scope" value="ended" defaultChecked={scope === 'ended'} /><span>תקופה כנראה הסתיימה <em>{c.ended}</em></span></label>
            <label><input type="radio" name="scope" value="checked" defaultChecked={scope === 'checked'} /><span>נבדקו <em>{c.checked}</em></span></label>
          </div>
          <label className="field">סוג<select name="type" defaultValue={sp.type ?? ''}><option value="">הכל</option>
            <option value="life">{PRODUCT_TYPES.life.he}</option><option value="pension">{PRODUCT_TYPES.pension.he}</option></select></label>
          <label className="field">מוצר<select name="subtype" defaultValue={sp.subtype ?? ''}><option value="">הכל</option>
            {Object.entries(SUBTYPES).filter(([, s]) => s.type !== 'elementary').map(([k, s]) => <option key={k} value={k}>{s.he}</option>)}</select></label>
          <span className="muted small" style={{ marginInlineStart: 'auto' }}>{res.total} פוליסות</span>
        </div>
      </AutoForm>
      <div className="card">
        <div className="table-wrap"><table>
          <thead><tr><th>לקוח</th><th>מוצר</th><th>חברה / פוליסה</th><th>תחילה</th><th>סיום משוער</th><th style={{ minWidth: 380 }}>בדיקה</th></tr></thead>
          <tbody>
            {res.rows.map((r: any) => (
              <tr key={r.id}>
                <td><Link href={`/customers/${r.lak_num}#overview`}><b>{r.full_name}</b></Link>
                  <div className="muted small">{r.id_number ? `ת.ז ${r.id_number}` : `מס' ${r.lak_num}`}{r.phone && <> · <a className="ltr" href={`tel:${r.phone}`}>{r.phone}</a></>}</div></td>
                <td>{SUBTYPES[r.subtype]?.icon} {subtypeLabel(r.subtype, r.product_type)}<div className="muted small">{r.title}{r.employer_paid ? ' · דרך מעסיק' : ''}</div></td>
                <td>{r.company_name}<div className="muted small"><span className="ltr">{r.policy_number}</span></div></td>
                <td>{fmtDate(r.start_date)}</td>
                <td>{r.expected_end_date ? fmtDate(r.expected_end_date) : <span className="muted">לא ידוע</span>}</td>
                <td><PolicyCheck compact policyKey={r.policy_key} status={r.status} note={r.check_note} checkedAt={r.checked_at} /></td>
              </tr>))}
            {!res.rows.length && <tr><td colSpan={6}><div className="empty-state">{scope === 'open' ? 'אין פוליסות שממתינות לבדיקה 🎉' : 'אין פוליסות להצגה'}</div></td></tr>}
          </tbody></table></div>
        <div className="pager"><span>עמוד {page} מתוך {pages}</span>
          <span className="row">{page > 1 && <Link className="btn ghost sm" href={link({ page: String(page - 1) })}>→ הקודם</Link>}
            {page < pages && <Link className="btn ghost sm" href={link({ page: String(page + 1) })}>הבא ←</Link>}</span></div>
      </div>
    </>
  );
}
