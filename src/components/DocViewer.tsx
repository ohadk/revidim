'use client';
import { useMemo, useState } from 'react';

type Doc = { id: number; description: string | null; doc_date: string | null; doc_type_label: string | null; policy_number: string | null;
  claim_number: number | null; url: string | null; file_path: string | null };
const fmt = (d: string | null) => (d ? `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}` : '—');

export default function DocViewer({ docs }: { docs: Doc[] }) {
  const [qv, setQ] = useState('');
  const [type, setType] = useState('');
  const [sel, setSel] = useState<Doc | null>(docs.find((d) => d.url) ?? null);
  const types = useMemo(() => [...new Set(docs.map((d) => d.doc_type_label).filter(Boolean))] as string[], [docs]);
  const shown = docs.filter((d) => (!type || d.doc_type_label === type) &&
    (!qv || `${d.description ?? ''} ${d.policy_number ?? ''}`.toLowerCase().includes(qv.toLowerCase())));
  const isPdf = sel?.file_path ? /\.tiff?$|\.pdf$/i.test(sel.file_path) : false;

  if (!docs.length) return <div className="empty-state">אין מסמכים ללקוח זה</div>;
  return (
    <div className="docs">
      <div className="docs-list">
        <div className="docs-tools">
          <input placeholder="חיפוש במסמכים…" value={qv} onChange={(e) => setQ(e.target.value)} />
          {types.length > 1 && <select value={type} onChange={(e) => setType(e.target.value)}>
            <option value="">כל הסוגים</option>{types.map((t) => <option key={t}>{t}</option>)}</select>}
        </div>
        <div className="muted small" style={{ padding: '0 12px 6px' }}>{shown.length} מסמכים</div>
        <ul>
          {shown.map((d) => (
            <li key={d.id}>
              <button className={`doc-item ${sel?.id === d.id ? 'on' : ''}`} onClick={() => setSel(d)} disabled={!d.url}>
                <span className="doc-ico" aria-hidden>{d.url ? '📄' : '⚠️'}</span>
                <span className="doc-main">
                  <b>{d.description || 'מסמך ללא תיאור'}</b>
                  <small>{fmt(d.doc_date)}{d.doc_type_label ? ` · ${d.doc_type_label}` : ''}{d.policy_number ? ` · פוליסה ${d.policy_number}` : ''}{!d.url ? ' · הקובץ חסר' : ''}</small>
                </span>
              </button>
            </li>
          ))}
        </ul>
      </div>
      <div className="docs-preview">
        {sel?.url ? (
          <>
            <div className="docs-preview-bar">
              <b>{sel.description || 'מסמך'}</b>
              <span className="row">
                <a className="btn ghost sm" href={sel.url} target="_blank">פתיחה בחלון ↗</a>
                <a className="btn ghost sm" href={`${sel.url}?download=1`}>הורדה (PDF)</a>
                <a className="btn ghost sm" href={`${sel.url}?raw=1`}>קובץ מקורי</a>
              </span>
            </div>
            {isPdf ? <iframe key={sel.id} src={sel.url} title={sel.description ?? 'מסמך'} />
              : <div className="empty-state">קובץ Word – <a href={sel.url}>להורדה</a></div>}
          </>
        ) : <div className="empty-state">בחרו מסמך מהרשימה</div>}
      </div>
    </div>
  );
}
