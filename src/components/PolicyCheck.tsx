'use client';
import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';

export default function PolicyCheck({ policyKey, status, note, checkedAt, compact }: {
  policyKey: string; status: string; note?: string | null; checkedAt?: string | null; compact?: boolean;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(note ?? '');
  const [err, setErr] = useState<string | null>(null);
  const [local, setLocal] = useState<string>(status);

  const save = (verdict: 'active' | 'inactive' | null) => start(async () => {
    setErr(null);
    const r = await fetch('/api/policy-checks', { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ policy_key: policyKey, verdict, note: text }) });
    if (!r.ok) { setErr('השמירה נכשלה'); return; }
    setLocal(verdict ?? 'unknown'); setEditing(false); router.refresh();
  });

  if (local !== 'unknown' && !editing) {
    return (
      <div className={`check done ${local}`}>
        <span className="check-verdict">{local === 'active' ? '✓ אושר פעיל' : '✕ סומן לא פעיל'}</span>
        {checkedAt && <span className="muted small">{new Date(checkedAt).toLocaleDateString('he-IL')}</span>}
        {note && <span className="small check-note">“{note}”</span>}
        <button className="linkbtn" onClick={() => setEditing(true)} disabled={pending}>שינוי</button>
      </div>
    );
  }
  return (
    <div className={`check ${compact ? 'compact' : ''}`}>
      {!compact && <span className="check-q">האם הפוליסה עדיין פעילה?</span>}
      <div className="check-actions">
        <button className="btn-yes" onClick={() => save('active')} disabled={pending}>✓ פעילה</button>
        <button className="btn-no" onClick={() => save('inactive')} disabled={pending}>✕ לא פעילה</button>
        <input className="check-input" placeholder="הערה (לא חובה) – למשל: נבדק בפורטל הר הביטוח" value={text}
          onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && save('active')} />
        {local !== 'unknown' && <button className="linkbtn" onClick={() => save(null)} disabled={pending}>ביטול סימון</button>}
        {editing && <button className="linkbtn" onClick={() => setEditing(false)}>סגור</button>}
      </div>
      {err && <span className="error small">{err}</span>}
    </div>
  );
}
