'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';

export default function Nav({ reviewCount, renewCount, taskCount }: { reviewCount: number; renewCount: number; taskCount: number }) {
  const path = usePathname();
  const items = [
    { href: '/', label: 'לוח בקרה', ico: '◧' },
    { href: '/customers', label: 'לקוחות', ico: '👥' },
    { href: '/renewals', label: 'חידושים', ico: '↻', count: renewCount },
    { href: '/review', label: 'לבדיקה', ico: '✓', count: reviewCount },
    { href: '/tasks', label: 'עדכונים לרבידים', ico: '⇄', count: taskCount },
    { href: '/sync', label: 'סנכרון', ico: '☁' },
    { href: '/export', label: 'ייצוא ו-API', ico: '⇩' },
  ];
  return (
    <nav className="nav">
      {items.map((i) => {
        const on = i.href === '/' ? path === '/' : path.startsWith(i.href);
        return (
          <Link key={i.href} href={i.href} className={on ? 'on' : ''} aria-current={on ? 'page' : undefined}>
            <span className="ico" aria-hidden>{i.ico}</span>{i.label}
            {!!i.count && <span className="badge-count">{i.count.toLocaleString('he-IL')}</span>}
          </Link>
        );
      })}
    </nav>
  );
}
