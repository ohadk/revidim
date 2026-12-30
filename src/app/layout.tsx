import './globals.css';
import Link from 'next/link';
import { Heebo } from 'next/font/google';
import Nav from '../components/Nav';
import GlobalSearch from '../components/GlobalSearch';
import { headers } from 'next/headers';
import { q } from '../lib/db';

const heebo = Heebo({ subsets: ['hebrew', 'latin'], variable: '--font-heebo', display: 'swap' });
export const metadata = { title: 'תיק לקוחות – רבידים' };
export const dynamic = 'force-dynamic';

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const h = await headers();
  if (h.get('x-pathname') === '/login') {
    return (<html lang="he" dir="rtl" className={heebo.variable}><body>{children}</body></html>);
  }
  const user = h.get('x-user');
  const [counts] = await q<{ review: number; renew: number; tasks: number; imported: string | null }>(`SELECT
    (SELECT count(*)::int FROM life_policies l JOIN customers c ON c.lak_num = l.lak_num WHERE NOT c.is_deleted AND l.status='unknown'
       AND (l.expected_end_date IS NULL OR l.expected_end_date >= current_date)) review,
    (SELECT count(*)::int FROM policies p WHERE status='active' AND renewed_by IS NULL AND end_date BETWEEN current_date AND current_date + 30
       AND NOT EXISTS (SELECT 1 FROM renewal_marks m WHERE m.policy_key = p.policy_key)) renew,
    (SELECT count(*)::int FROM agency_tasks WHERE status = 'open') tasks,
    (SELECT max(finished_at)::text FROM import_runs) imported`);
  return (
    <html lang="he" dir="rtl" className={heebo.variable}>
      <body>
        <div className="shell">
          <aside className="side">
            <Link href="/" className="brand"><span className="brand-mark">ר</span><span>תיק לקוחות<small>נתוני רבידים</small></span></Link>
            <Nav reviewCount={counts.review} renewCount={counts.renew} taskCount={counts.tasks} />
            <div className="side-foot">סנכרון אחרון מרבידים:<br />{counts.imported ? new Date(counts.imported).toLocaleString('he-IL', { dateStyle: 'short', timeStyle: 'short' }) : '—'}
              <form action="/api/logout" method="post" className="logout"><span>{user && user !== 'api' ? `מחובר: ${user}` : ''}</span><button className="btn ghost sm">יציאה</button></form>
            </div>
          </aside>
          <div className="main">
            <div className="topbar"><GlobalSearch /></div>
            <div className="content">{children}</div>
          </div>
        </div>
      </body>
    </html>
  );
}
