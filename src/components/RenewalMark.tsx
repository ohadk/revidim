'use client';
import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';

export const REASON_HE: Record<string, string> = { price: 'מחיר', other_agent: 'עבר לסוכן אחר', sold: 'מכר את הרכב / הנכס', cancelled: 'ביטל את הביטוח', other: 'אחר' };

/** "לא מחדש" on a renewal row: mark with a reason, or clear the mark. */
export default function RenewalMark({ policyKey, decision, reason, note, by }: { policyKey: string; decision?: string | null; reason?: string | null; note?: string | null; by?: string | null }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [r, setR] = useState('price');
  const [n, setN] = useState('');
  const [pending, start] = useTransition();
  const [err, setErr] = useState(false);
  const save = (d: 'not_renewing' | null) => start(async () => {
    setErr(false);
    const res = await fetch('/api/renewal-marks', { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ policy_key: policyKey, decision: d, reason: r, note: n }) });
    if (!res.ok) { setErr(true); return; }
    setOpen(false); router.refresh();
  });
  if (decision === 'not_renewing') return (
    <div className="renew-mark">
      <span className="pill tone-gray" title={[note, by && `סומן ע"י ${by}`].filter(Boolean).join(' · ')}>✕ לא מחדש · {REASON_HE[reason ?? 'other']}</span>
      {note && <div className="muted small">{note}</div>}
      <button className="linkbtn small" disabled={pending} onClick={() => save(null)}>ביטול הסימון</button>
    </div>);
  if (!open) return <button className="btn ghost sm" onClick={() => setOpen(true)}>✕ לא מחדש</button>;
  return (
    <div className="renew-form">
      <select value={r} onChange={(e) => setR(e.target.value)} aria-label="סיבה">
        {Object.entries(REASON_HE).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
      <input value={n} onChange={(e) => setN(e.target.value)} placeholder="הערה (לא חובה)" />
      <span className="row" style={{ gap: 6 }}>
        <button className="btn sm" disabled={pending} onClick={() => save('not_renewing')}>שמירה</button>
        <button className="btn ghost sm" onClick={() => setOpen(false)}>ביטול</button></span>
      {err && <span className="form-err small">השמירה נכשלה</span>}
    </div>);
}
