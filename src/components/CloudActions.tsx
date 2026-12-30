'use client';
// Actions on a customer from the web app. None of them writes to Revidim: each creates a card in "עדכונים לרבידים"
// so the agency enters it in Revidim by hand (and the next sync brings it back from Revidim).
import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';

type Mode = null | 'note' | 'document' | 'contact' | 'policy';
import { SUBTYPES, PRODUCT_TYPES } from '../lib/labels';
const FIELDS: [string, string, string?][] = [
  ['phone_mobile', 'נייד', 'ltr'], ['phone_mobile2', 'נייד 2', 'ltr'], ['phone_home', 'טלפון בבית', 'ltr'], ['phone_work', 'טלפון בעבודה', 'ltr'],
  ['email', 'אימייל', 'ltr'], ['address', 'כתובת'], ['city', 'עיר'], ['zip', 'מיקוד', 'ltr'],
];

export default function CloudActions({ lak, customer, policies, openTasks, companies = [] }: {
  lak: number; customer: Record<string, any>; policies: { key: string; label: string; number: string }[]; openTasks: number;
  companies?: { code: number; name: string }[];
}) {
  const [subtype, setSubtype] = useState('car');
  const router = useRouter();
  const [mode, setMode] = useState<Mode>(null);
  const [pending, start] = useTransition();
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  const finish = (msg: string) => { setMode(null); setErr(null); setDone(msg); router.refresh(); setTimeout(() => setDone(null), 6000); };
  const call = (fn: () => Promise<Response>, msg: string) => start(async () => {
    setErr(null);
    const r = await fn();
    if (!r.ok) { setErr((await r.json().catch(() => null))?.error ?? 'השמירה נכשלה'); return; }
    finish(msg);
  });

  const submitNote = (f: FormData) => {
    const key = String(f.get('policy') ?? '');
    call(() => fetch(`/api/customers/${lak}/notes`, { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ text: f.get('text'), policy_number: policies.find((p) => p.key === key)?.number ?? null }) }),
      'ההערה נשמרה ונוצר כרטיס להזנה ברבידים');
  };
  const submitDoc = (f: FormData) => {
    const file = f.get('file');
    if (file instanceof File && file.size > 4 * 1024 * 1024) { setErr('הקובץ גדול מ-4MB'); return; }
    call(() => fetch(`/api/customers/${lak}/upload`, { method: 'POST', body: f }), 'המסמך הועלה (מוצפן) ונוצר כרטיס לסריקה ברבידים');
  };
  const submitContact = (f: FormData) => {
    const changes: Record<string, string> = {};
    for (const [k] of FIELDS) { const v = String(f.get(k) ?? ''); if (v.trim() !== (customer[k] ?? '')) changes[k] = v; }
    if (!Object.keys(changes).length) { setErr('לא שונה אף שדה'); return; }
    call(() => fetch(`/api/customers/${lak}/contact-update`, { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ changes, note: f.get('note') }) }), 'נוצר כרטיס לעדכון הפרטים ברבידים');
  };

  const submitPolicy = (f: FormData) => call(() => fetch(`/api/customers/${lak}/policy-new`, { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify(Object.fromEntries(f.entries())) }), 'הפוליסה נשמרה ונוצר כרטיס להקמה ברבידים');

  return (
    <div className="cloud-actions">
      <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
        <button className={'btn ghost sm' + (mode === 'note' ? ' on' : '')} onClick={() => setMode(mode === 'note' ? null : 'note')}>＋ הערה</button>
        <button className={'btn ghost sm' + (mode === 'document' ? ' on' : '')} onClick={() => setMode(mode === 'document' ? null : 'document')}>＋ מסמך</button>
        <button className={'btn ghost sm' + (mode === 'policy' ? ' on' : '')} onClick={() => setMode(mode === 'policy' ? null : 'policy')}>＋ פוליסה</button>
        <button className={'btn ghost sm' + (mode === 'contact' ? ' on' : '')} onClick={() => setMode(mode === 'contact' ? null : 'contact')}>✎ עדכון פרטי קשר</button>
        {openTasks > 0 && <a className="pill tone-amber" href={`/tasks?customer=${lak}`}>{openTasks} עדכונים ממתינים להזנה ברבידים</a>}
        {done && <span className="pill tone-green" role="status">✓ {done}</span>}
      </div>
      {mode && (
        <form className="card card-pad cloud-form" action={mode === 'note' ? submitNote : mode === 'document' ? submitDoc : mode === 'policy' ? submitPolicy : submitContact}>
          <p className="muted small" style={{ marginTop: 0 }}>השינוי לא נכתב לרבידים אוטומטית — ייווצר כרטיס ב"עדכונים לרבידים" והמשרד יזין אותו ברבידים.</p>
          {mode === 'note' && <>
            <label>הערה<textarea name="text" rows={3} required autoFocus /></label>
            {policies.length > 0 && <label>פוליסה (לא חובה)<select name="policy" defaultValue=""><option value="">—</option>
              {policies.map((p) => <option key={p.key} value={p.key}>{p.label}</option>)}</select></label>}
          </>}
          {mode === 'document' && <>
            <label>קובץ (PDF / תמונה, עד 4MB)<input type="file" name="file" required accept=".pdf,.tif,.tiff,.jpg,.jpeg,.png,.doc,.docx" /></label>
            <label>תיאור<input name="description" placeholder="למשל: רישיון רכב 2027" /></label>
            {policies.length > 0 && <label>פוליסה (לא חובה)<select name="policy_key" defaultValue=""><option value="">—</option>
              {policies.map((p) => <option key={p.key} value={p.key}>{p.label}</option>)}</select></label>}
          </>}
          {mode === 'policy' && <>
            <div className="form-grid">
              <label>סוג<select name="subtype" value={subtype} onChange={(e) => setSubtype(e.target.value)}>
                {(Object.keys(PRODUCT_TYPES) as (keyof typeof PRODUCT_TYPES)[]).map((t) => (
                  <optgroup key={t} label={PRODUCT_TYPES[t].he}>{Object.entries(SUBTYPES).filter(([, v]) => v.type === t)
                    .map(([k, v]) => <option key={k} value={k}>{v.icon} {v.he}</option>)}</optgroup>))}</select></label>
              <label>חברת ביטוח<select name="company_code" defaultValue=""><option value="">—</option>
                {companies.map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}</select></label>
              <label>מס' פוליסה<input name="policy_number" required dir="ltr" /></label>
              {subtype === 'car' && <label>מס' רכב<input name="car_number" dir="ltr" /></label>}
              <label>תחילת ביטוח<input name="start_date" type="date" /></label>
              <label>סיום ביטוח<input name="end_date" type="date" /></label>
              <label>פרמיה (₪)<input name="premium" inputMode="decimal" dir="ltr" /></label>
            </div>
            <label>הערה (לא חובה)<input name="note" /></label>
          </>}
          {mode === 'contact' && <>
            <div className="form-grid">{FIELDS.map(([k, label, dir]) => (
              <label key={k}>{label}<input name={k} defaultValue={customer[k] ?? ''} dir={dir === 'ltr' ? 'ltr' : undefined} /></label>))}</div>
            <label>הערה למשרד (לא חובה)<input name="note" /></label>
          </>}
          {err && <div className="form-err" role="alert">{err}</div>}
          <div className="row" style={{ gap: 8, marginTop: 12 }}>
            <button className="btn" disabled={pending}>{pending ? 'שומר…' : 'שמירה'}</button>
            <button type="button" className="btn ghost" onClick={() => { setMode(null); setErr(null); }}>ביטול</button>
          </div>
        </form>)}
    </div>
  );
}
