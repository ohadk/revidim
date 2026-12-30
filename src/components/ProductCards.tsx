import { POLICY_STATUS, SUBTYPES, subtypeLabel, fmtDate, fmtMoney, daysUntil } from '../lib/labels';
import PolicyCheck from './PolicyCheck';

const Fact = ({ k, v }: { k: string; v: React.ReactNode }) => (v == null || v === '' || v === '—' ? null : <div><dt>{k}</dt><dd>{v}</dd></div>);

const DocsLink = ({ policyKey, n }: { policyKey: string; n?: number }) => (n ? (
  <a className="product-docs" href={`#documents:${policyKey}`}>📄 {n === 1 ? 'מסמך אחד' : `${n} מסמכים`}</a>) : null);

export function ElementaryCard({ p, docCount }: { p: any; docCount?: number }) {
  const st = POLICY_STATUS[p.status] ?? POLICY_STATUS.expired;
  const days = p.status === 'active' ? daysUntil(p.end_date) : null;
  return (
    <div className={`card product t-${p.product_type} ${p.status === 'active' ? '' : 'past'}`}>
      <div className="product-head">
        <div className="product-title">
          <b>{SUBTYPES[p.subtype]?.icon} {p.product_name ?? subtypeLabel(p.subtype, p.product_type)}</b>
          <small>{p.company_name ?? `חברה ${p.company_code}`} · פוליסה <span className="ltr">{p.policy_number}</span></small>
        </div>
        <span className={`pill tone-${st.tone}`}>{st.he}</span>
      </div>
      <dl className="product-facts">
        <Fact k="תקופה" v={`${fmtDate(p.start_date)} – ${fmtDate(p.end_date)}`} />
        {days != null && <Fact k="לחידוש" v={<span className={`days ${days <= 14 ? 'urgent' : days <= 30 ? 'soon' : ''}`}>{days} ימים</span>} />}
        <Fact k="פרמיה" v={fmtMoney(p.premium_total)} />
        <Fact k="רכב" v={p.car_number} />
        <Fact k="סוכן" v={p.agent_name} />
        {p.renewed_by_number && <Fact k="חודשה" v={<>פוליסה <span className="ltr">{p.renewed_by_number}</span></>} />}
      </dl>
      {p.endorsements.length > 1 && (
        <details><summary>{p.endorsements.length} תוספות</summary>
          <table className="subtable"><thead><tr><th>#</th><th>מ-</th><th>עד</th><th>סוג</th><th className="num">פרמיה</th></tr></thead>
            <tbody>{p.endorsements.map((e: any) => (
              <tr key={e.id}><td>{e.endorsement_no}</td><td>{fmtDate(e.start_date)}</td><td>{fmtDate(e.end_date)}</td>
                <td>{[e.is_cancellation && 'ביטול', e.is_renewal && 'חידוש', e.is_deleted && 'נמחקה'].filter(Boolean).join(', ') || '—'}</td>
                <td className="num">{fmtMoney(e.premium)}</td></tr>))}</tbody></table>
        </details>)}
      <DocsLink policyKey={p.policy_key} n={docCount} />
    </div>
  );
}

export function LifeCard({ l, docCount }: { l: any; docCount?: number }) {
  const st = POLICY_STATUS[l.status] ?? POLICY_STATUS.unknown;
  const ended = l.status === 'unknown' && l.expected_end_date && l.expected_end_date < new Date().toISOString().slice(0, 10);
  return (
    <div className={`card product t-${l.product_type} ${l.status === 'inactive' || ended ? 'past' : ''}`}>
      <div className="product-head">
        <div className="product-title">
          <b>{SUBTYPES[l.subtype]?.icon} {subtypeLabel(l.subtype, l.product_type)}{l.title ? ` – ${l.title}` : ''}</b>
          <small>{l.company_name ?? `חברה ${l.company_code}`} · פוליסה <span className="ltr">{l.policy_number}</span>{l.employer_paid ? ' · דרך מעסיק' : ''}</small>
        </div>
        <span className={`pill tone-${st.tone}`}>{ended ? 'כנראה הסתיימה' : st.he}</span>
      </div>
      <dl className="product-facts">
        <Fact k="תחילה" v={fmtDate(l.start_date)} />
        <Fact k="סיום משוער" v={l.expected_end_date ? fmtDate(l.expected_end_date) : 'לא ידוע'} />
        <Fact k="פרמיה (2010)" v={fmtMoney(l.premium_total)} />
        <Fact k="מעסיק" v={l.employer_name} />
      </dl>
      {l.coverages.length > 0 && (
        <details><summary>{l.coverages.length} כיסויים</summary>
          <table className="subtable"><thead><tr><th>כיסוי</th><th>סוג</th><th>תחילה</th><th className="num">פרמיה</th><th className="num">סכום ביטוח</th><th>תקופה</th></tr></thead>
            <tbody>{l.coverages.map((c: any) => (
              <tr key={c.id}><td>{c.plan_name ?? c.product_name ?? '—'}</td><td>{subtypeLabel(c.subtype, c.product_type)}</td><td>{fmtDate(c.start_date)}</td>
                <td className="num">{fmtMoney(c.premium)}</td><td className="num">{fmtMoney(c.sum_insured)}</td>
                <td>{c.duration_years ? `${c.duration_years} שנים` : c.until_age ? `עד גיל ${c.until_age}` : '—'}</td></tr>))}</tbody></table>
        </details>)}
      <DocsLink policyKey={l.policy_key} n={docCount} />
      <PolicyCheck policyKey={l.policy_key} status={l.status} note={l.check_note} checkedAt={l.checked_at} />
    </div>
  );
}
