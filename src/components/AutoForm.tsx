'use client';
import { useRef, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';

/** GET form that navigates as soon as a select / checkbox changes (search text submits on Enter). Drops empty params. */
export default function AutoForm({ action, children, className }: { action: string; children: ReactNode; className?: string }) {
  const ref = useRef<HTMLFormElement>(null);
  const router = useRouter();
  const go = () => {
    const fd = new FormData(ref.current!);
    const u = new URLSearchParams();
    const multi = new Map<string, string[]>();
    for (const [k, v] of fd.entries()) if (v !== '') (multi.get(k) ?? multi.set(k, []).get(k)!).push(String(v));
    for (const [k, vs] of multi) u.set(k, vs.join(','));
    router.push(`${action}${u.toString() ? '?' + u : ''}`);
  };
  return (
    <form ref={ref} className={className} onSubmit={(e) => { e.preventDefault(); go(); }}
      onChange={(e) => { const t = e.target as unknown as HTMLInputElement; if (!(t.tagName === 'INPUT' && ['text', 'search'].includes(t.type))) go(); }}>
      {children}
    </form>
  );
}
