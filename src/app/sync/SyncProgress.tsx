'use client';
import { useEffect, useRef, useState } from 'react';
import type { SyncStatus } from '../../lib/sync';

const STATUS_HE: Record<string, string> = { active: 'לקוחות פעילים', needs_check: 'לבדיקה (חיים/פנסיה)', inactive: 'לא פעילים' };
const ORDER = ['active', 'needs_check', 'inactive'];
const SOURCE_HE: Record<string, string> = { revidim: 'לפי מספר פוליסה ברבידים', ocr: 'זוהה מתוך הסריקה (OCR)', description: 'לפי תיאור המסמך' };
const n = (x: number) => Math.round(x).toLocaleString('he-IL');
// LRI…PDI keep '1.70 GB' in order inside right-to-left Hebrew text
const gb = (b: number) => '\u2066' + (b / 1e9 >= 1 ? `${(b / 1e9).toFixed(2)} GB` : `${Math.round(b / 1e6)} MB`) + '\u2069';
const pct = (a: number, b: number) => (b ? Math.min(100, (a / b) * 100) : 0);

function Bar({ value, total, label, detail, tone = 'accent' }: { value: number; total: number; label: string; detail: string; tone?: string }) {
  const p = pct(value, total);
  return (
    <div className="sync-row">
      <div className="sync-row-head"><b>{label}</b><span className="muted">{detail}</span><span className="sync-pct">{p.toFixed(p < 10 && p > 0 ? 1 : 0)}%</span></div>
      <div className="sync-bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(p)} aria-label={label}>
        <div className={`sync-fill tone-${tone}`} style={{ width: `${p}%` }} />
      </div>
    </div>
  );
}

const ago = (iso: string | null) => {
  if (!iso) return null;
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  return s < 90 ? 'עכשיו' : s < 3600 ? `לפני ${Math.round(s / 60)} דק׳` : new Date(iso).toLocaleString('he-IL', { dateStyle: 'short', timeStyle: 'short' });
};

export default function SyncProgress({ initial }: { initial: SyncStatus }) {
  const [s, setS] = useState(initial);
  const prev = useRef<{ t: number; bytes: number } | null>(null);
  const [rate, setRate] = useState<number | null>(null); // bytes / s
  useEffect(() => {
    const tick = async () => {
      const r = await fetch('/api/sync-status', { cache: 'no-store' }).catch(() => null);
      if (!r?.ok) return;
      const next: SyncStatus = await r.json();
      const bytes = next.storage.reduce((a, x) => a + x.up_bytes, 0);
      const now = Date.now();
      if (prev.current && now > prev.current.t) {
        const v = (bytes - prev.current.bytes) / ((now - prev.current.t) / 1000);
        setRate((old) => (v > 0 ? (old ? old * 0.6 + v * 0.4 : v) : old && next.uploadActivity.per_min ? old : null));
      }
      prev.current = { t: now, bytes };
      setS(next);
    };
    const id = setInterval(tick, 3000);
    tick();
    return () => clearInterval(id);
  }, []);

  const st = [...s.storage].sort((a, b) => ORDER.indexOf(a.status) - ORDER.indexOf(b.status));
  const tot = st.reduce((a, x) => ({ files: a.files + x.files, bytes: a.bytes + x.bytes, upf: a.upf + x.up_files, upb: a.upb + x.up_bytes }), { files: 0, bytes: 0, upf: 0, upb: 0 });
  const uploading = s.uploadActivity.per_min > 0;
  const remaining = tot.bytes - tot.upb;
  const eta = uploading && rate ? remaining / rate / 60 : null;

  const docs = s.links.reduce((a, x) => a + x.n, 0);
  const linked = s.links.filter((x) => x.source).reduce((a, x) => a + x.n, 0);
  const ocr = [...s.ocr].sort((a, b) => ORDER.indexOf(a.status) - ORDER.indexOf(b.status));
  const ocrRunning = s.ocrActivity.per_min > 0;

  return (
    <div className="sync">
      <section className="card sync-card">
        <div className="sync-card-head">
          <h2>☁️ העלאת מסמכים מוצפנים</h2>
          <span className={`pill ${uploading ? 'tone-green' : 'tone-gray'}`}>{uploading ? `● מעלה עכשיו · ${n(s.uploadActivity.per_min)} קבצים לדקה` : 'לא פעיל כרגע'}</span>
        </div>
        <div className="sync-total">
          <div><strong>{n(tot.upf)}</strong> <span className="muted">מתוך {n(tot.files)} קבצים</span></div>
          <div><strong>{gb(tot.upb)}</strong> <span className="muted">מתוך {gb(tot.bytes)}</span></div>
          {eta != null && <div><strong>{eta < 1 ? 'פחות מדקה' : `~${Math.round(eta)} דק׳`}</strong> <span className="muted">נותרו לכל המסמכים בקצב הנוכחי ({'\u2066'}{(rate! / 1e6).toFixed(1)} MB/s{'\u2069'})</span></div>}
          {s.uploadActivity.last && <div className="muted">העלאה אחרונה: {ago(s.uploadActivity.last)}</div>}
        </div>
        <Bar value={tot.upb} total={tot.bytes} label="כל המסמכים" detail={`${gb(tot.upb)} / ${gb(tot.bytes)}`} />
        {st.map((x) => <Bar key={x.status} value={x.up_bytes} total={x.bytes} label={STATUS_HE[x.status] ?? x.status}
          detail={`${n(x.up_files)} / ${n(x.files)} קבצים · ${gb(x.up_bytes)} / ${gb(x.bytes)}`} tone={x.up_files === x.files ? 'green' : 'accent'} />)}
        <p className="muted small">כל קובץ מוצפן במחשב לפני ההעלאה (AES-256, מפתח נפרד לכל קובץ). בענן נשמרים רק נתונים מוצפנים בשמות אקראיים.</p>
      </section>

      <section className="card sync-card">
        <div className="sync-card-head">
          <h2>🔗 שיוך מסמכים לפוליסות</h2>
          <span className={`pill ${ocrRunning ? 'tone-green' : 'tone-gray'}`}>{ocrRunning ? `● סורק עכשיו · ${n(s.ocrActivity.per_min)} סריקות לדקה` : 'לא פעיל כרגע'}</span>
        </div>
        <div className="sync-total">
          <div><strong>{n(linked)}</strong> <span className="muted">מתוך {n(docs)} מסמכים משויכים לפוליסה ({pct(linked, docs).toFixed(0)}%)</span></div>
        </div>
        <Bar value={linked} total={docs} label="מסמכים משויכים לפוליסה" detail={`${n(linked)} / ${n(docs)}`} tone="green" />
        <ul className="sync-sources">
          {s.links.filter((x) => x.source).sort((a, b) => b.n - a.n).map((x) => <li key={x.source}><span>{SOURCE_HE[x.source!] ?? x.source}</span><b>{n(x.n)}</b></li>)}
          <li className="muted"><span>לא משויכים (אין מספר פוליסה במסמך)</span><b>{n(docs - linked)}</b></li>
        </ul>
        {ocr.length > 0 && <>
          <h3 className="sync-sub">סריקת OCR של מסמכים ללא מספר פוליסה</h3>
          {ocr.map((x) => <Bar key={x.status} value={x.done} total={x.eligible} label={STATUS_HE[x.status] ?? x.status}
            detail={`${n(x.done)} / ${n(x.eligible)} סריקות`} tone={x.done === x.eligible ? 'green' : 'accent'} />)}
          {s.ocrActivity.last && <p className="muted small">סריקה אחרונה: {ago(s.ocrActivity.last)}. מסמך משויך רק אם נמצא בו מספר של אחת מפוליסות אותו לקוח (דיוק נבדק: 96%).</p>}
        </>}
      </section>
    </div>
  );
}
