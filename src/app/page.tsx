import Link from 'next/link';
import { getDashboard } from '../lib/dashboard';
import { PRODUCT_TYPES, SUBTYPES, subtypeLabel, fmtDate, daysUntil, type ProductType } from '../lib/labels';

export const dynamic = 'force-dynamic';
const n = (v: number | undefined) => (v ?? 0).toLocaleString('he-IL');

export default async function Dashboard() {
  const d = await getDashboard();
  const total = (d.status.active ?? 0) + (d.status.needs_check ?? 0) + (d.status.inactive ?? 0);
  const typeRow = (t: ProductType) => d.types.find((x) => x.type === t) ?? { customers: 0, active: 0, unknown: 0 };
  const reviewPct = d.review.checked + d.review.policies ? Math.round((d.review.checked / (d.review.checked + d.review.policies)) * 100) : 0;

  return (
    <>
      <div className="page-head">
        <div><h1>לוח בקרה</h1><p>תמונת מצב של תיק הלקוחות</p></div>
        <div className="row"><Link className="btn ghost" href="/export">⇩ ייצוא נתונים</Link><Link className="btn" href="/customers">כל הלקוחות</Link></div>
      </div>

      <div className="kpis">
        <Link href="/customers?status=active" className="card kpi">
          <span className="kpi-label"><span className="pill pill-active">פעילים</span></span>
          <span className="kpi-value">{n(d.status.active)}</span>
          <span className="kpi-sub">לקוחות עם פוליסה בתוקף או פוליסה שאושרה</span>
        </Link>
        <Link href="/review" className="card kpi">
          <span className="kpi-label"><span className="pill pill-needs_check">לבדיקה</span></span>
          <span className="kpi-value">{n(d.status.needs_check)}</span>
          <span className="kpi-sub">{n(d.review.policies)} פוליסות חיים/פנסיה שסטטוסן לא ידוע</span>
        </Link>
        <Link href="/renewals" className="card kpi">
          <span className="kpi-label">↻ חידושים ב-30 יום</span>
          <span className="kpi-value">{n(d.renewalCounts.d30)}</span>
          <span className="kpi-sub">{n(d.renewalCounts.d60)} ב-60 יום · {n(d.renewalCounts.d90)} ב-90 יום</span>
        </Link>
        <Link href="/customers?status=inactive" className="card kpi">
          <span className="kpi-label"><span className="pill pill-inactive">לא פעילים</span></span>
          <span className="kpi-value">{n(d.status.inactive)}</span>
          <span className="kpi-sub">מתוך {n(total)} לקוחות בתיק</span>
        </Link>
      </div>

      <div className="grid-3" style={{ marginBottom: 16 }}>
        {(Object.keys(PRODUCT_TYPES) as ProductType[]).map((t) => {
          const r = typeRow(t);
          const subs = d.subtypes.filter((s) => s.type === t).sort((a, b) => b.active + b.unknown - (a.active + a.unknown));
          const max = Math.max(1, ...subs.map((s) => s.active + s.unknown));
          return (
            <div key={t} className={`card typecard t-${t}`}>
              <div className="typecard-head"><span className="typedot" /><h3>{PRODUCT_TYPES[t].he}</h3>
                <Link className="small" style={{ marginInlineStart: 'auto' }} href={`/customers?type=${t}`}>ללקוחות ←</Link></div>
              <div className="typecard-stats">
                <div><b>{n(r.active)}</b><span>לקוחות פעילים</span></div>
                {t !== 'elementary' && <div><b>{n(r.unknown)}</b><span>לבדיקה</span></div>}
                <div><b>{n(r.customers)}</b><span>היו אי פעם</span></div>
              </div>
              <div className="bars">
                {subs.filter((s) => s.active + s.unknown > 0).slice(0, 6).map((s) => (
                  <Link key={s.subtype} href={`/customers?subtype=${s.subtype}`} className="bar-row"
                    title={`${subtypeLabel(s.subtype, t)}: ${s.active} פעילות${t !== 'elementary' ? `, ${s.unknown} לבדיקה` : ''}, ${s.total} סה"כ`}>
                    <span>{SUBTYPES[s.subtype]?.icon} {subtypeLabel(s.subtype, t)}</span>
                    <span className="bar-track">
                      {s.active > 0 && <span className="bar-fill" style={{ width: `${(s.active / max) * 100}%` }} />}
                      {s.unknown > 0 && <span className="bar-fill unknown" style={{ width: `${(s.unknown / max) * 100}%` }} />}
                    </span>
                    <span className="bar-val">{t === 'elementary' ? n(s.active) : <>{s.active > 0 && <>{n(s.active)} פעילות{s.unknown > 0 && ' · '}</>}{s.unknown > 0 && <>{n(s.unknown)} לבדיקה</>}</>}</span>
                  </Link>
                ))}
              </div>
              <div className="legend"><span><i style={{ background: 'var(--tc)' }} />פוליסות פעילות</span>
                {t !== 'elementary' && <span><i className="bar-fill unknown" />לבדיקה</span>}</div>
            </div>
          );
        })}
      </div>

      <div className="grid-2">
        <div className="card">
          <div className="card-head"><h2>חידושים קרובים (30 יום)</h2><Link href="/renewals" className="small">לכל החידושים ←</Link></div>
          {d.renewals.length ? (
            <ul className="list">{d.renewals.map((r: any) => {
              const days = daysUntil(r.end_date) ?? 0;
              return (
                <li key={r.id}><Link className="list-item" href={`/customers/${r.lak_num}`}>
                  <span className="avatar sm">{SUBTYPES[r.subtype]?.icon ?? '📄'}</span>
                  <span className="grow"><b>{r.full_name}</b><small>{r.product_name ?? subtypeLabel(r.subtype)} · {r.company_name}{r.car_number ? ` · רכב ${r.car_number}` : ''}</small></span>
                  <span className="muted small">{fmtDate(r.end_date)}</span>
                  <span className={`days ${days <= 7 ? 'urgent' : days <= 14 ? 'soon' : ''}`}>{days === 0 ? 'היום' : days === 1 ? 'מחר' : `עוד ${days} ימים`}</span>
                </Link></li>);
            })}</ul>
          ) : <div className="empty-state">אין חידושים פתוחים ב-30 הימים הקרובים 🎉</div>}
        </div>

        <div className="stack">
          <div className="card card-pad stack" style={{ gap: 10 }}>
            <div className="row spread"><h2>בדיקת פוליסות חיים ופנסיה</h2><Link href="/review" className="btn sm">התחלת בדיקה</Link></div>
            <p className="muted small" style={{ margin: 0 }}>מודול החיים ברבידים לא עודכן מאז 2010, ולכן לא ידוע אם הפוליסות עדיין פעילות. סמנו כל פוליסה כפעילה / לא פעילה – הסימון נשמר גם בסנכרון הבא.</p>
            <div className="progress" aria-label={`${reviewPct}% נבדקו`}><div style={{ width: `${reviewPct}%` }} /></div>
            <div className="row spread small"><span>{n(d.review.checked)} נבדקו</span><span>{n(d.review.policies)} פוליסות של {n(d.review.customers)} לקוחות ממתינות</span></div>
          </div>
          <div className="card">
            <div className="card-head"><h2>פוליסות אלמנטריות פעילות לפי חברה</h2></div>
            <div className="card-pad bars t-elementary">
              {d.companies.map((c) => (
                <div key={c.name} className="bar-row" title={`${c.name}: ${c.active} פוליסות פעילות`}>
                  <span>{c.name}</span>
                  <span className="bar-track"><span className="bar-fill" style={{ width: `${(c.active / d.companies[0].active) * 100}%` }} /></span>
                  <span className="bar-val">{n(c.active)}</span>
                </div>))}
            </div>
          </div>
        </div>
      </div>
    </>
  );
}
