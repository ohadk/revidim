'use client';
import { useEffect, useState, type ReactNode } from 'react';

export default function Tabs({ tabs }: { tabs: { id: string; label: string; count?: number; content: ReactNode }[] }) {
  const [active, setActive] = useState(tabs[0]?.id);
  useEffect(() => {
    const fromHash = () => { const h = window.location.hash.slice(1).split(':')[0]; if (tabs.some((t) => t.id === h)) setActive(h); };
    fromHash(); window.addEventListener('hashchange', fromHash);
    return () => window.removeEventListener('hashchange', fromHash);
  }, [tabs]);
  return (
    <>
      <div className="tabs" role="tablist">
        {tabs.map((t) => (
          <button key={t.id} role="tab" aria-selected={active === t.id} className={`tab ${active === t.id ? 'on' : ''}`}
            onClick={() => { setActive(t.id); history.replaceState(null, '', '#' + t.id); }}>
            {t.label}{t.count != null && <span className="tab-count">{t.count.toLocaleString('he-IL')}</span>}
          </button>
        ))}
      </div>
      {tabs.map((t) => <div key={t.id} role="tabpanel" hidden={active !== t.id} className="tabpanel">{t.content}</div>)}
    </>
  );
}
