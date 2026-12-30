import Link from 'next/link';
import { getRenewals } from '../../lib/dashboard';
import { SUBTYPES, subtypeLabel, fmtDate, fmtMoney, daysUntil } from '../../lib/labels';
import AutoForm from '../../components/AutoForm';
import RenewalMark from '../../components/RenewalMark';

export const dynamic = 'force-dynamic';

export default async function RenewalsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const days = [30, 60, 90].includes(Number(sp.days)) ? Number(sp.days) : 30;
  const rows = await getRenewals(days, sp.renewed === '1', sp.subtype, sp.marked === '1');
  const wa = (p: string) => { const d = p.replace(/\D/g, ''); return d.startsWith('05') ? `https://wa.me/972${d.slice(1)}` : null; };
  return (
    <>
      <div className="page-head">
        <div><h1>חידושים</h1><p>פוליסות אלמנטריות שמסתיימות ב-{days} הימים הקרובים ועדיין לא חודשו</p></div>
        <a className="btn ghost sm" href={`/api/export/policies?status=active`}>⇩ ייצוא פוליסות פעילות</a>
      </div>
      <AutoForm action="/renewals" className="card filters">
        <div className="filters-row">
          <div className="seg" role="radiogroup" aria-label="טווח">
            {[30, 60, 90].map((d) => <label key={d}><input type="radio" name="days" value={d} defaultChecked={days === d} /><span>{d} יום</span></label>)}
          </div>
          <label className="field">מוצר<select name="subtype" defaultValue={sp.subtype ?? ''}><option value="">הכל</option>
            {['car', 'home', 'business', 'liability', 'personal_accident', 'other'].map((s) => <option key={s} value={s}>{subtypeLabel(s)}</option>)}</select></label>
          <label className="checkbox"><input type="checkbox" name="renewed" value="1" defaultChecked={sp.renewed === '1'} /> הצג גם פוליסות שכבר חודשו</label>
          <label className="checkbox"><input type="checkbox" name="marked" value="1" defaultChecked={sp.marked === '1'} /> הצג גם "לא מחדש"</label>
          <span className="muted small" style={{ marginInlineStart: 'auto' }}>{rows.length} פוליסות</span>
        </div>
      </AutoForm>
      <div className="card table-wrap">
        <table>
          <thead><tr><th>מסתיימת</th><th>לקוח</th><th>מוצר</th><th>חברה</th><th>פוליסה</th><th className="num">פרמיה</th><th>יצירת קשר</th><th>חידוש</th></tr></thead>
          <tbody>
            {rows.map((r: any) => {
              const d = daysUntil(r.end_date) ?? 0;
              const w = r.phone && wa(r.phone);
              return (
                <tr key={r.id} className={r.decision ? 'row-muted' : undefined}>
                  <td><span className={`days ${d <= 7 ? 'urgent' : d <= 14 ? 'soon' : ''}`}>{d < 0 ? `לפני ${-d} ימים` : d === 0 ? 'היום' : d === 1 ? 'מחר' : `עוד ${d} ימים`}</span>
                    <div className="muted small">{fmtDate(r.end_date)}</div></td>
                  <td><Link href={`/customers/${r.lak_num}`}><b>{r.full_name}</b></Link><div className="muted small">מס' {r.lak_num}</div></td>
                  <td>{SUBTYPES[r.subtype]?.icon} {r.product_name ?? subtypeLabel(r.subtype)}{r.car_number && <div className="muted small">רכב {r.car_number}</div>}</td>
                  <td>{r.company_name}</td>
                  <td className="ltr">{r.policy_number}{r.renewed_by && <div className="pill tone-green" style={{ marginTop: 2 }}>חודשה</div>}</td>
                  <td className="num">{fmtMoney(r.premium_total)}</td>
                  <td><span className="row">
                    {r.phone && <a className="btn ghost sm" href={`tel:${r.phone}`}>📞 <span className="ltr">{r.phone}</span></a>}
                    {w && <a className="btn ghost sm" href={w} target="_blank">💬</a>}
                    {r.email && <a className="btn ghost sm" href={`mailto:${r.email}`}>✉️</a>}
                  </span></td>
                  <td>{!r.renewed_by && <RenewalMark policyKey={r.policy_key} decision={r.decision} reason={r.mark_reason} note={r.mark_note} by={r.marked_by} />}</td>
                </tr>);
            })}
            {!rows.length && <tr><td colSpan={8}><div className="empty-state">אין פוליסות לחידוש בטווח הזה</div></td></tr>}
          </tbody>
        </table>
      </div>
      <p className="muted small">“חודשה” = נמצאה ללקוח פוליסה חדשה מאותו סוג שמתחילה סמוך לתאריך הסיום. “לא מחדש” נשמר באתר בלבד ומוסתר מהרשימה (ומהספירה בתפריט).</p>
    </>
  );
}
