'use client';
import { useEffect, useMemo, useState } from 'react';

type Doc = { id: number; description: string | null; doc_date: string | null; doc_type_label: string | null; policy_number: string | null;
  claim_number: number | null; url: string | null; file_path: string | null; policy_key?: string | null; link_source?: string | null; not_synced?: boolean };

const AUTO: Record<string, string> = { ocr: 'זוהה אוטומטית מתוך הסריקה', description: 'זוהה מתיאור המסמך' };
const fmt = (d: string | null) => (d ? `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}` : '—');

export default function DocViewer({ docs, policyLabels = {} }: { docs: Doc[]; policyLabels?: Record<string, string> }) {
  const [qv, setQ] = useState('');
  const [type, setType] = useState('');
  const [policy, setPolicy] = useState(''); // '' = all, '-' = not linked, else policy_key
  // a product card links to #documents:<policy_key>
  useEffect(() => {
    const fromHash = () => { const h = decodeURIComponent(window.location.hash.slice(1)); const i = h.indexOf(':');
      if (i > 0 && h.slice(0, i) === 'documents') setPolicy(h.slice(i + 1)); };
    fromHash(); window.addEventListener('hashchange', fromHash);
    return () => window.removeEventListener('hashchange', fromHash);
  }, []);
  const linked = useMemo(() => {
    const n: Record<string, number> = {};
    for (const d of docs) if (d.policy_key) n[d.policy_key] = (n[d.policy_key] ?? 0) + 1;
    return Object.entries(n).sort((a, b) => b[1] - a[1]);
  }, [docs]);
  const unlinked = docs.filter((d) => !d.policy_key).length;
  const [sel, setSel] = useState<Doc | null>(docs.find((d) => d.url) ?? null);
  const types = useMemo(() => [...new Set(docs.map((d) => d.doc_type_label).filter(Boolean))] as string[], [docs]);
  const shown = docs.filter((d) => (!type || d.doc_type_label === type) &&
    (!policy || (policy === '-' ? !d.policy_key : d.policy_key === policy)) &&
    (!qv || `${d.description ?? ''} ${d.policy_number ?? ''}`.toLowerCase().includes(qv.toLowerCase())));
  const isPdf = sel?.file_path ? /\.tiff?$|\.pdf$/i.test(sel.file_path) : false;

  if (!docs.length) return <div className="empty-state">אין מסמכים ללקוח זה</div>;
  return (
    <div className="docs">
      <div className="docs-list">
        <div className="docs-tools">
          <input placeholder="חיפוש במסמכים…" value={qv} onChange={(e) => setQ(e.target.value)} />
          {linked.length > 0 && <select value={policy} onChange={(e) => setPolicy(e.target.value)} aria-label="סינון לפי פוליסה">
            <option value="">כל הפוליסות</option>
            {linked.map(([k, n]) => <option key={k} value={k}>{policyLabels[k] ?? k} ({n})</option>)}
            {unlinked > 0 && <option value="-">לא משויכים לפוליסה ({unlinked})</option>}</select>}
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
                  <small>{fmt(d.doc_date)}{d.doc_type_label ? ` · ${d.doc_type_label}` : ''}{!d.url ? (d.not_synced ? ' · טרם הועלה לענן' : ' · הקובץ חסר') : ''}</small>
                  {d.policy_key ? <small className={`doc-policy ${d.link_source && AUTO[d.link_source] ? 'auto' : ''}`} title={d.link_source ? AUTO[d.link_source] : undefined}>
                    🔗 {policyLabels[d.policy_key] ?? d.policy_number}{d.link_source && AUTO[d.link_source] ? ' · אוטומטי' : ''}</small>
                    : d.policy_number ? <small>פוליסה {d.policy_number}</small> : null}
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
              <span className="doc-title"><b>{sel.description || 'מסמך'}</b>
                {sel.policy_key && <small className="muted">🔗 {policyLabels[sel.policy_key] ?? ''}{sel.link_source && AUTO[sel.link_source] ? ` · ${AUTO[sel.link_source]}` : ''}</small>}</span>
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
