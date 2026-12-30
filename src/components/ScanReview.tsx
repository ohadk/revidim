'use client';
// One unassigned scan at a time: preview on one side, "who is it?" on the other (OCR suggestions or a customer search).
import { useEffect, useMemo, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { LoadingDoc, useDocument } from './DocViewer';

type Sug = { lak_num: number; score: number; full_name?: string | null; id_number?: string | null; status?: string | null;
  reasons: { kind: string; value: string; policy_key?: string }[] };
type Scan = { id: number; file_path: string; file_date: string | null; pages: number | null; in_storage: boolean; suggestions: Sug[];
  status: string; assigned_lak: number | null; assigned_name?: string | null; resolved_by: string | null; note: string | null; document_id: number | null };
const KIND: Record<string, string> = { id: 'ת.ז', policy: 'פוליסה', car: 'רכב', phone: 'טלפון' };
const fmt = (d: string | null) => (d ? new Date(d).toLocaleDateString('he-IL') : '—');

export default function ScanReview({ scans, done }: { scans: Scan[]; done: boolean }) {
  const router = useRouter();
  const [selId, setSelId] = useState<number | null>(scans[0]?.id ?? null);
  const sel = scans.find((s) => s.id === selId) ?? null;
  const doc = useMemo(() => (sel ? { id: -sel.id, url: `/api/scans/${sel.id}/file`, file_path: sel.file_path } as any : null), [sel?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const [load, retry] = useDocument(doc);
  const [query, setQuery] = useState('');
  const [found, setFound] = useState<Sug[]>([]);
  const [pick, setPick] = useState<Sug | null>(null);
  const [desc, setDesc] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [pending, start] = useTransition();
  useEffect(() => { setPick(sel?.suggestions[0] ?? null); setQuery(''); setFound([]); setDesc(''); setErr(null); }, [sel?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (query.trim().length < 2) { setFound([]); return; }
    const t = setTimeout(async () => {
      const r = await fetch(`/api/customers?q=${encodeURIComponent(query)}&pageSize=6`);
      const j = await r.json().catch(() => null);
      setFound((j?.rows ?? []).map((c: any) => ({ lak_num: c.lak_num, score: 0, full_name: c.full_name, id_number: c.id_number, status: c.status, reasons: [] })));
    }, 250);
    return () => clearTimeout(t);
  }, [query]);
  const act = (body: object) => start(async () => {
    setErr(null);
    const r = await fetch(`/api/scans/${sel!.id}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    if (!r.ok) { setErr((await r.json().catch(() => null))?.error ?? 'הפעולה נכשלה'); return; }
    const i = scans.findIndex((s) => s.id === sel!.id);
    setSelId(scans[i + 1]?.id ?? scans[i - 1]?.id ?? null);
    router.refresh();
  });
  const policyOf = (g: Sug | null) => g?.reasons.find((r) => r.policy_key)?.policy_key ?? null;

  if (!scans.length) return <div className="card empty-state" style={{ padding: 40 }}>{done ? 'עדיין לא טופלו סריקות' : '🎉 אין סריקות בקבוצה הזו'}</div>;
  return (
    <div className="docs scans">
      <div className="docs-list">
        <ul>{scans.map((s) => (
          <li key={s.id}><button className={`doc-item ${s.id === selId ? 'on' : ''}`} onClick={() => setSelId(s.id)}>
            <span className="doc-ico" aria-hidden>{s.status === 'deleted' ? '🗑️' : s.status === 'assigned' ? '✅' : s.suggestions.length ? '💡' : '📄'}</span>
            <span className="doc-main">
              <b>{s.status === 'assigned' ? `שויכה ל${s.assigned_name ?? `לקוח ${s.assigned_lak}`}` : s.status === 'deleted' ? 'נמחקה'
                : s.suggestions[0]?.full_name ? `אולי: ${s.suggestions[0].full_name}` : 'סריקה ללא שיוך'}</b>
              <small>{fmt(s.file_date)}{s.pages ? ` · ${s.pages} עמ'` : ''}{!s.in_storage ? ' · טרם הועלתה' : ''}{s.resolved_by ? ` · ${s.resolved_by}` : ''}</small>
            </span></button></li>))}</ul>
      </div>
      <div className="docs-preview">
        {sel && <>
          <div className="scan-panel">
            {sel.status !== 'open' ? (
              <div className="row" style={{ gap: 10, flexWrap: 'wrap' }}>
                <span className={`pill ${sel.status === 'assigned' ? 'tone-green' : 'tone-gray'}`}>{sel.status === 'assigned' ? `✓ שויכה ל${sel.assigned_name ?? sel.assigned_lak}` : 'נמחקה'}</span>
                {sel.assigned_lak && <a href={`/customers/${sel.assigned_lak}#documents`}>לתיק הלקוח ←</a>}
                {sel.note && <span className="muted small">“{sel.note}”</span>}
                <button className="btn ghost sm" disabled={pending} onClick={() => act({ action: 'reopen' })}>ביטול והחזרה לרשימה</button>
              </div>
            ) : <>
              <div className="scan-q">למי שייכת הסריקה?</div>
              {sel.suggestions.length > 0 && <div className="scan-sugs">{sel.suggestions.map((g) => (
                <button key={g.lak_num} className={`scan-sug ${pick?.lak_num === g.lak_num ? 'on' : ''}`} onClick={() => setPick(g)}>
                  <b>{g.full_name ?? `לקוח ${g.lak_num}`}</b>
                  <small>מס' {g.lak_num}{g.id_number ? ` · ת.ז ${g.id_number}` : ''}</small>
                  <small className="scan-why">זוהה בסריקה: {g.reasons.map((r) => `${KIND[r.kind]} ${r.value}`).join(' · ')}</small>
                </button>))}</div>}
              <div className="scan-search">
                <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="חיפוש לקוח אחר: שם, ת.ז, טלפון…" />
                {found.length > 0 && <div className="scan-found">{found.map((g) => (
                  <button key={g.lak_num} className={pick?.lak_num === g.lak_num ? 'on' : ''} onClick={() => { setPick(g); setFound([]); setQuery(g.full_name ?? ''); }}>
                    {g.full_name} <small className="muted">מס' {g.lak_num}{g.id_number ? ` · ת.ז ${g.id_number}` : ''}</small></button>))}</div>}
              </div>
              <div className="row" style={{ gap: 8, flexWrap: 'wrap', marginTop: 10 }}>
                <input className="scan-desc" value={desc} onChange={(e) => setDesc(e.target.value)} placeholder="תיאור המסמך (לא חובה)" />
                <button className="btn" disabled={!pick || pending} onClick={() => act({ action: 'assign', lak_num: pick!.lak_num, description: desc, policy_key: policyOf(pick) })}>
                  ✓ שיוך{pick ? ` ל${pick.full_name ?? pick.lak_num}` : ''}</button>
                <button className="btn ghost" disabled={pending} onClick={() => { if (confirm('למחוק את הסריקה מהרשימה? (הקובץ נשאר במחשב המשרד)')) act({ action: 'delete', note: desc }); }}>🗑 מחיקה</button>
                <button className="btn ghost" disabled={pending} onClick={() => { const i = scans.findIndex((s) => s.id === sel.id); setSelId(scans[i + 1]?.id ?? sel.id); }}>דילוג ←</button>
              </div>
              {err && <div className="form-err">{err}</div>}
            </>}
          </div>
          {load.state === 'ready' ? <iframe key={sel.id} src={load.url} title="סריקה" />
            : load.state === 'error' ? <div className="doc-loading"><div style={{ fontSize: 34 }}>⚠️</div><div className="doc-loading-msg">{load.error}</div>
                <button className="btn sm" onClick={retry}>ניסיון נוסף</button></div>
            : <LoadingDoc key={sel.id} load={load} />}
        </>}
      </div>
    </div>
  );
}
