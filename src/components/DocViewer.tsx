'use client';
import { useEffect, useMemo, useRef, useState } from 'react';

export type Doc = { id: number; description: string | null; doc_date: string | null; doc_type_label: string | null; policy_number: string | null;
  claim_number: number | null; url: string | null; file_path: string | null; policy_key?: string | null; link_source?: string | null;
  not_synced?: boolean; comment_count?: number; origin?: string };
export type Contact = { name?: string | null; mobile?: string | null; email?: string | null };

const AUTO: Record<string, string> = { ocr: 'זוהה אוטומטית מתוך הסריקה', description: 'זוהה מתיאור המסמך' };
const fmt = (d: string | null) => (d ? `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}` : '—');
const intl = (p: string) => { const d = p.replace(/\D/g, ''); return d.startsWith('0') ? '972' + d.slice(1) : d; };
const isPdfLike = (p: string | null) => !!p && /\.tiff?$|\.pdf$/i.test(p);
const fileName = (d: Doc) => `${(d.description || 'מסמך').replace(/[\\/:*?"<>|]+/g, ' ').trim().slice(0, 60)}${d.doc_date ? ' ' + fmt(d.doc_date).replace(/\//g, '-') : ''}.pdf`;

// documents already loaded in this page (switching back is instant); kept small
const blobCache = new Map<number, Blob>();
const remember = (id: number, b: Blob) => { blobCache.set(id, b); if (blobCache.size > 12) blobCache.delete(blobCache.keys().next().value!); };

type Load = { state: 'idle' | 'waiting' | 'downloading' | 'ready' | 'error'; pct?: number; url?: string; blob?: Blob; error?: string };

export function useDocument(doc: Doc | null): [Load, () => void] {
  const [load, setLoad] = useState<Load>({ state: 'idle' });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!doc?.url || !isPdfLike(doc.file_path)) { setLoad({ state: 'idle' }); return; }
    let objectUrl: string | null = null;
    const show = (blob: Blob) => { objectUrl = URL.createObjectURL(blob); setLoad({ state: 'ready', url: objectUrl, blob }); };
    const cached = blobCache.get(doc.id);
    if (cached) { show(cached); return () => { if (objectUrl) URL.revokeObjectURL(objectUrl); }; }
    const ctl = new AbortController();
    setLoad({ state: 'waiting' });
    (async () => {
      const r = await fetch(doc.url!, { signal: ctl.signal });
      if (!r.ok) throw new Error(r.status === 404 ? 'הקובץ לא נמצא בענן' : `שגיאה ${r.status}`);
      const total = Number(r.headers.get('content-length')) || 0;
      const reader = r.body!.getReader();
      const parts: Uint8Array[] = [];
      let got = 0;
      setLoad({ state: 'downloading', pct: 0 });
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        parts.push(value); got += value.length;
        if (total) setLoad({ state: 'downloading', pct: Math.min(99, Math.round((got / total) * 100)) });
      }
      const blob = new Blob(parts as BlobPart[], { type: r.headers.get('content-type') ?? 'application/pdf' });
      remember(doc.id, blob);
      show(blob);
    })().catch((e) => { if (!ctl.signal.aborted) setLoad({ state: 'error', error: String(e?.message ?? e) }); });
    return () => { ctl.abort(); if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [doc?.id, attempt]); // eslint-disable-line react-hooks/exhaustive-deps
  return [load, () => setAttempt((a) => a + 1)];
}

export function LoadingDoc({ load }: { load: Load }) {
  const [secs, setSecs] = useState(0);
  useEffect(() => { const t = setInterval(() => setSecs((s) => s + 1), 1000); return () => clearInterval(t); }, []);
  const msg = load.state === 'downloading' ? `טוען את המסמך${load.pct ? ` · ${load.pct}%` : '…'}`
    : secs < 2 ? 'מביא את הסריקה המוצפנת…' : secs < 5 ? 'מפענח את ההצפנה…' : 'ממיר את הסריקה ל-PDF…';
  return (
    <div className="doc-loading" role="status" aria-live="polite">
      <div className="doc-loading-art" aria-hidden>
        <div className="sheet s3" /><div className="sheet s2" />
        <div className="sheet s1"><i /><i /><i /><i /><i /><span className="scan" /></div>
      </div>
      <div className="doc-loading-msg">{msg}</div>
      <div className="doc-loading-bar"><span style={load.state === 'downloading' && load.pct ? { width: `${load.pct}%`, animation: 'none' } : undefined} /></div>
      {secs >= 8 && load.state === 'waiting' && <div className="muted small">סריקות ארוכות לוקחות כמה שניות בפעם הראשונה</div>}
    </div>
  );
}

function ShareMenu({ doc, load, contact }: { doc: Doc; load: Load; contact?: Contact }) {
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const close = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', close); return () => document.removeEventListener('mousedown', close);
  }, []);
  const name = fileName(doc);
  const text = `${contact?.name ? `שלום ${contact.name.split(' ')[0]}, ` : ''}מצורף המסמך: ${doc.description || 'מסמך'}${doc.doc_date ? ` (${fmt(doc.doc_date)})` : ''}`;
  const getFile = async () => {
    const blob = load.blob ?? (await (await fetch(doc.url!)).blob());
    return new File([blob], name, { type: blob.type || 'application/pdf' });
  };
  const touch = typeof window !== 'undefined' && matchMedia('(pointer: coarse)').matches;
  const canShareFiles = typeof navigator !== 'undefined' && !!navigator.canShare;
  const download = (f: File) => { const a = document.createElement('a'); a.href = URL.createObjectURL(f); a.download = f.name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 4000); };
  const flash = (m: string) => { setNote(m); setTimeout(() => setNote(null), 7000); };

  const nativeShare = async () => {
    const f = await getFile();
    if (navigator.canShare?.({ files: [f] })) { try { await navigator.share({ files: [f], title: name, text }); } catch { /* cancelled */ } return true; }
    return false;
  };
  const viaWhatsApp = async () => {
    setOpen(false);
    if (touch && (await nativeShare())) return; // phone: the share sheet attaches the file (choose WhatsApp)
    const f = await getFile();
    download(f);
    window.open(contact?.mobile ? `https://wa.me/${intl(contact.mobile)}?text=${encodeURIComponent(text)}` : `https://wa.me/?text=${encodeURIComponent(text)}`, '_blank');
    flash('הקובץ ירד למחשב — גררו אותו לשיחת הוואטסאפ שנפתחה');
  };
  const viaEmail = async () => {
    setOpen(false);
    if (touch && (await nativeShare())) return;
    const f = await getFile();
    download(f);
    window.location.href = `mailto:${contact?.email ?? ''}?subject=${encodeURIComponent(doc.description || 'מסמך')}&body=${encodeURIComponent(text + '\n')}`;
    flash('הקובץ ירד למחשב — צרפו אותו למייל שנפתח');
  };
  return (
    <div className="share" ref={ref}>
      <button className="btn sm" onClick={() => setOpen((o) => !o)} aria-expanded={open} disabled={!doc.url}>↗ שיתוף</button>
      {open && (
        <div className="share-menu" role="menu">
          <button role="menuitem" onClick={viaWhatsApp}><span className="share-ico wa">💬</span>
            <span>וואטסאפ{contact?.mobile ? <small className="ltr">{contact.mobile}</small> : <small>בחירת איש קשר</small>}</span></button>
          <button role="menuitem" onClick={viaEmail}><span className="share-ico">✉️</span>
            <span>מייל{contact?.email ? <small className="ltr">{contact.email}</small> : <small>כתובת לבחירה</small>}</span></button>
          {canShareFiles && <button role="menuitem" onClick={async () => { setOpen(false); if (!(await nativeShare())) flash('הדפדפן לא תומך בשיתוף קבצים — השתמשו בהורדה'); }}>
            <span className="share-ico">📤</span><span>שיתוף אחר…<small>Messages, AirDrop, Teams…</small></span></button>}
          <div className="share-hint">הקובץ עצמו נשלח — לא קישור למערכת</div>
        </div>)}
      {note && <div className="share-toast" role="status">{note}</div>}
    </div>
  );
}

function Comments({ doc, onCount }: { doc: Doc; onCount: (n: number) => void }) {
  const [items, setItems] = useState<{ id: number; text: string; created_by: string; created_at: string }[] | null>(null);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let live = true; setItems(null);
    fetch(`/api/documents/${doc.id}/comments`).then((r) => r.json()).then((x) => { if (live) { setItems(Array.isArray(x) ? x : []); onCount(Array.isArray(x) ? x.length : 0); } });
    return () => { live = false; };
  }, [doc.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const add = async () => {
    if (!text.trim()) return;
    setBusy(true);
    const r = await fetch(`/api/documents/${doc.id}/comments`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text }) });
    setBusy(false);
    if (r.ok) { const c = await r.json(); const next = [...(items ?? []), c]; setItems(next); onCount(next.length); setText(''); }
  };
  const del = async (id: number) => {
    await fetch(`/api/documents/${doc.id}/comments`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ delete: id }) });
    const next = (items ?? []).filter((c) => c.id !== id); setItems(next); onCount(next.length);
  };
  return (
    <div className="doc-comments">
      {items === null ? <div className="muted small">טוען הערות…</div> : items.map((c) => (
        <div key={c.id} className="doc-comment">
          <div className="doc-comment-text">{c.text}</div>
          <div className="muted small">{c.created_by} · {new Date(c.created_at).toLocaleString('he-IL', { dateStyle: 'short', timeStyle: 'short' })}
            <button className="linkbtn small" onClick={() => del(c.id)} title="מחיקה (רק של מי שכתב)">מחיקה</button></div>
        </div>))}
      <div className="doc-comment-add">
        <input value={text} onChange={(e) => setText(e.target.value)} placeholder="הוספת הערה למסמך…" onKeyDown={(e) => { if (e.key === 'Enter') add(); }} />
        <button className="btn sm" onClick={add} disabled={busy || !text.trim()}>הוספה</button>
      </div>
    </div>
  );
}

export default function DocViewer({ docs, policyLabels = {}, contact }: { docs: Doc[]; policyLabels?: Record<string, string>; contact?: Contact }) {
  const [qv, setQ] = useState('');
  const [type, setType] = useState('');
  const [policy, setPolicy] = useState(''); // '' = all, '-' = not linked, else policy_key
  const [counts, setCounts] = useState<Record<number, number>>(() => Object.fromEntries(docs.map((d) => [d.id, d.comment_count ?? 0])));
  const [showComments, setShowComments] = useState(false);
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
  const [load, retry] = useDocument(sel);
  const types = useMemo(() => [...new Set(docs.map((d) => d.doc_type_label).filter(Boolean))] as string[], [docs]);
  const shown = docs.filter((d) => (!type || d.doc_type_label === type) &&
    (!policy || (policy === '-' ? !d.policy_key : d.policy_key === policy)) &&
    (!qv || `${d.description ?? ''} ${d.policy_number ?? ''}`.toLowerCase().includes(qv.toLowerCase())));
  const pdfLike = isPdfLike(sel?.file_path ?? null);
  // a filter that hides the open document moves the preview to the first one still shown
  const shownKey = shown.map((d) => d.id).join(',');
  useEffect(() => { if (sel && !shown.some((d) => d.id === sel.id)) setSel(shown.find((d) => d.url) ?? null); }, [shownKey]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (sel && (counts[sel.id] ?? 0) > 0) setShowComments(true); }, [sel?.id]); // eslint-disable-line react-hooks/exhaustive-deps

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
                  <small>{fmt(d.doc_date)}{d.doc_type_label ? ` · ${d.doc_type_label}` : ''}{!d.url ? (d.not_synced ? ' · טרם הועלה לענן' : ' · הקובץ חסר') : ''}
                    {d.origin === 'cloud' ? ' · נוסף באתר' : ''}{counts[d.id] ? ` · 💬 ${counts[d.id]}` : ''}</small>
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
              <span className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                <ShareMenu doc={sel} load={load} contact={contact} />
                <button className={'btn ghost sm' + (showComments ? ' on' : '')} onClick={() => setShowComments((s) => !s)}>💬 הערות{counts[sel.id] ? ` (${counts[sel.id]})` : ''}</button>
                <a className="btn ghost sm" href={load.url ?? sel.url} target="_blank">פתיחה בחלון ↗</a>
                <a className="btn ghost sm" href={load.url ?? `${sel.url}?download=1`} download={fileName(sel)}>הורדה</a>
                <a className="btn ghost sm" href={`${sel.url}?raw=1`}>קובץ מקורי</a>
              </span>
            </div>
            {showComments && <Comments doc={sel} onCount={(n) => setCounts((c) => ({ ...c, [sel.id]: n }))} />}
            {!pdfLike ? <div className="empty-state">קובץ Word – <a href={sel.url}>להורדה</a></div>
              : load.state === 'ready' ? <iframe key={sel.id} src={load.url} title={sel.description ?? 'מסמך'} />
              : load.state === 'error' ? <div className="doc-loading"><div style={{ fontSize: 34 }}>⚠️</div><div className="doc-loading-msg">לא הצלחנו לפתוח את המסמך</div>
                  <div className="muted small">{load.error}</div><button className="btn sm" onClick={retry}>ניסיון נוסף</button></div>
              : <LoadingDoc key={sel.id} load={load} />}
          </>
        ) : <div className="empty-state">בחרו מסמך מהרשימה</div>}
      </div>
    </div>
  );
}
