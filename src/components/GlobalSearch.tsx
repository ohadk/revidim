'use client';
import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { initials } from '../lib/labels';

type Hit = { lak_num: number; full_name: string | null; id_number: string | null; phone: string | null; city: string | null; status: string };
const STATUS_HE: Record<string, string> = { active: 'פעיל', needs_check: 'לבדיקה', inactive: 'לא פעיל' };

export default function GlobalSearch() {
  const router = useRouter();
  const [qv, setQ] = useState('');
  const [hits, setHits] = useState<Hit[]>([]);
  const [total, setTotal] = useState(0);
  const [open, setOpen] = useState(false);
  const [sel, setSel] = useState(-1);
  const box = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === '/' && !(e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement)) { e.preventDefault(); input.current?.focus(); }
    };
    const onClick = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    window.addEventListener('keydown', onKey); window.addEventListener('mousedown', onClick);
    return () => { window.removeEventListener('keydown', onKey); window.removeEventListener('mousedown', onClick); };
  }, []);

  useEffect(() => {
    if (qv.trim().length < 2) { setHits([]); setTotal(0); return; }
    const ctl = new AbortController();
    const t = setTimeout(() => {
      fetch(`/api/customers?pageSize=8&sort=products&includeDeleted=1&q=${encodeURIComponent(qv.trim())}`, { signal: ctl.signal })
        .then((r) => r.json()).then((d) => { setHits(d.rows ?? []); setTotal(d.total ?? 0); setSel(-1); setOpen(true); }).catch(() => {});
    }, 180);
    return () => { clearTimeout(t); ctl.abort(); };
  }, [qv]);

  const go = (lak: number) => { setOpen(false); setQ(''); router.push(`/customers/${lak}`); };
  const all = () => { setOpen(false); router.push(`/customers?q=${encodeURIComponent(qv.trim())}`); };

  return (
    <div className="gsearch" ref={box}>
      <span className="gsearch-icon" aria-hidden>⌕</span>
      <input ref={input} value={qv} onChange={(e) => setQ(e.target.value)} onFocus={() => hits.length && setOpen(true)}
        placeholder="חיפוש לקוח: שם, ת.ז, טלפון, מס' פוליסה, מס' רכב…" aria-label="חיפוש לקוח"
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') { e.preventDefault(); setSel((s) => Math.min(s + 1, hits.length - 1)); }
          else if (e.key === 'ArrowUp') { e.preventDefault(); setSel((s) => Math.max(s - 1, -1)); }
          else if (e.key === 'Enter') { e.preventDefault(); if (sel >= 0 && hits[sel]) go(hits[sel].lak_num); else if (qv.trim()) all(); }
          else if (e.key === 'Escape') setOpen(false);
        }} />
      <kbd className="gsearch-kbd">/</kbd>
      {open && qv.trim().length >= 2 && (
        <div className="gsearch-pop" role="listbox">
          {hits.length === 0 && <div className="gsearch-empty">לא נמצאו לקוחות</div>}
          {hits.map((h, i) => (
            <button key={h.lak_num} className={`gsearch-hit ${i === sel ? 'sel' : ''}`} onMouseEnter={() => setSel(i)} onClick={() => go(h.lak_num)}>
              <span className="avatar sm">{initials(h.full_name)}</span>
              <span className="gsearch-main"><b>{h.full_name ?? '(ללא שם)'}</b>
                <small>{[h.id_number && `ת.ז ${h.id_number}`, h.phone, h.city].filter(Boolean).join(' · ')}</small></span>
              <span className={`pill pill-${h.status}`}>{STATUS_HE[h.status] ?? h.status}</span>
            </button>
          ))}
          {total > hits.length && <button className="gsearch-all" onClick={all}>הצג את כל {total.toLocaleString('he-IL')} התוצאות ←</button>}
        </div>
      )}
    </div>
  );
}

