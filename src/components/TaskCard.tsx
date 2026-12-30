'use client';
import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';

const KIND: Record<string, { ico: string; he: string; todo: string }> = {
  note: { ico: '📝', he: 'הערה חדשה', todo: 'להוסיף את ההערה בתיק הלקוח ברבידים' },
  document: { ico: '📄', he: 'מסמך חדש', todo: 'להוריד את המסמך ולסרוק / לצרף אותו לתיק ברבידים' },
  contact_update: { ico: '☎️', he: 'עדכון פרטי קשר', todo: 'לעדכן את הפרטים בכרטיס הלקוח ברבידים' },
  policy_new: { ico: '🛡️', he: 'פוליסה חדשה', todo: 'להקים את הפוליסה בתיק הלקוח ברבידים (הכרטיס ייסגר לבד כשהפוליסה תגיע מרבידים)' },
};

function Copy({ text }: { text: string }) {
  const [ok, setOk] = useState(false);
  return <button type="button" className="linkbtn small" onClick={() => { navigator.clipboard.writeText(text); setOk(true); setTimeout(() => setOk(false), 1500); }}>
    {ok ? '✓ הועתק' : 'העתקה'}</button>;
}
const ago = (iso: string) => {
  const m = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  return m < 60 ? `לפני ${Math.max(1, m)} דק'` : m < 1440 ? `לפני ${Math.round(m / 60)} שע'` : new Date(iso).toLocaleDateString('he-IL');
};

export default function TaskCard({ t }: { t: any }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [note, setNote] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const k = KIND[t.kind] ?? { ico: '•', he: t.kind, todo: '' };
  const p = t.payload ?? {};
  const mark = (status: 'done' | 'skipped' | 'open') => start(async () => {
    setErr(null);
    const r = await fetch(`/api/tasks/${t.id}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ status, note }) });
    if (!r.ok) setErr('השמירה נכשלה'); else router.refresh();
  });
  const open = t.status === 'open';

  return (
    <article className={`card task task-${t.status}`}>
      <header className="task-head">
        <span className="task-ico" aria-hidden>{k.ico}</span>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
            <b>{k.he}</b>
            <Link href={`/customers/${t.lak_num}`}>{t.customer_name ?? `לקוח ${t.lak_num}`}</Link>
            <span className="muted small">מס' לקוח {t.lak_num}{t.id_number ? ` · ת.ז ${t.id_number}` : ''}</span>
          </div>
          <div className="muted small">{t.created_by ? `נוסף ע"י ${t.created_by} · ` : ''}{ago(t.created_at)}</div>
        </div>
        {!open && <span className={`pill ${t.status === 'done' ? 'tone-green' : 'tone-gray'}`}>{t.status === 'done' ? '✓ הוזן ברבידים' : 'דולג'}</span>}
      </header>

      {open && k.todo && <div className="task-todo">מה לעשות: {k.todo}</div>}

      <div className="task-body">
        {t.kind === 'note' && <>
          <div className="task-quote">{p.text}</div>
          <div className="row small muted" style={{ gap: 12 }}>
            {p.policy_number && <span>פוליסה <span className="ltr">{p.policy_number}</span></span>}
            {p.date && <span>תאריך {new Date(p.date).toLocaleDateString('he-IL')}</span>}
            <Copy text={p.text ?? ''} />
          </div>
        </>}
        {t.kind === 'document' && <>
          <div className="row" style={{ gap: 10, flexWrap: 'wrap' }}>
            <span className="task-file">📎 <span className="ltr">{p.file_name}</span> <span className="muted small">({Math.round((p.size ?? 0) / 1024)} KB)</span></span>
            {t.document_id && <><a className="btn sm" href={`/api/documents/${t.document_id}?raw=1`} target="_blank">צפייה</a>
              <a className="btn ghost sm" href={`/api/documents/${t.document_id}?raw=1&download=1`}>⇩ הורדה</a></>}
          </div>
          {p.description && p.description !== p.file_name && <div style={{ marginTop: 6 }}>{p.description}</div>}
          {p.revidim_path && <div className="small muted" style={{ marginTop: 4 }}>הסריקה כבר נמצאת בתיקיית רבידים (ללא רשומה): <span className="ltr">{p.revidim_path}</span></div>}
          {t.policy_number && <div className="small muted" style={{ marginTop: 4 }}>לשייך לפוליסה {t.policy_company ?? ''} <span className="ltr">{t.policy_number}</span></div>}
        </>}
        {t.kind === 'policy_new' && <>
          <table className="task-table"><tbody>{([['סוג', p.subtype_label], ['חברה', p.company_name], ['מס\' פוליסה', p.policy_number],
            ['תקופה', [p.start_date, p.end_date].filter(Boolean).map((d: string) => new Date(d).toLocaleDateString('he-IL')).join(' – ')],
            ['פרמיה', p.premium && `₪${p.premium}`], ['מס\' רכב', p.car_number]] as [string, string | null][]).filter(([, v]) => v).map(([k, v]) => (
            <tr key={k}><td>{k}</td><td><b dir="auto">{v}</b></td><td>{(k.startsWith('מס') || k === 'פרמיה') && <Copy text={String(v).replace('₪', '')} />}</td></tr>))}</tbody></table>
          {p.note && <div className="small" style={{ marginTop: 6 }}>הערה: {p.note}</div>}
        </>}
        {t.kind === 'contact_update' && <>
          <table className="task-table"><thead><tr><th>שדה</th><th>ברבידים כעת</th><th>הערך החדש</th><th /></tr></thead>
            <tbody>{(p.changes ?? []).map((c: any) => (
              <tr key={c.field}><td>{c.label}</td><td className="muted"><s>{c.old || '—'}</s></td>
                <td><b dir="auto">{c.new || '(למחוק)'}</b></td><td>{c.new && <Copy text={c.new} />}</td></tr>))}</tbody></table>
          {p.note && <div className="small" style={{ marginTop: 6 }}>הערה: {p.note}</div>}
        </>}
      </div>

      {open ? (
        <footer className="task-foot">
          <input className="task-note" placeholder="הערה (לא חובה)" value={note} onChange={(e) => setNote(e.target.value)} />
          <button className="btn" disabled={pending} onClick={() => mark('done')}>✓ הוזן ברבידים</button>
          <button className="btn ghost" disabled={pending} onClick={() => mark('skipped')}>דילוג</button>
          {err && <span className="form-err">{err}</span>}
        </footer>
      ) : (
        <footer className="task-foot muted small">
          {t.resolved_by} · {t.resolved_at && new Date(t.resolved_at).toLocaleString('he-IL', { dateStyle: 'short', timeStyle: 'short' })}
          {t.resolution_note && <> · “{t.resolution_note}”</>}
          <button className="linkbtn small" disabled={pending} onClick={() => mark('open')}>החזרה לפתוחים</button>
        </footer>
      )}
    </article>
  );
}
