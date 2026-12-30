import Link from 'next/link';
import { listScans, scanCounts, type ScanView } from '../../../lib/scans';
import ScanReview from '../../../components/ScanReview';

export const dynamic = 'force-dynamic';

export default async function ScansPage({ searchParams }: { searchParams: Promise<{ view?: string; page?: string }> }) {
  const sp = await searchParams;
  const view = (['suggested', 'unsuggested', 'done'].includes(sp.view ?? '') ? sp.view : 'suggested') as ScanView;
  const page = Math.max(1, Number(sp.page ?? 1));
  const [res, c] = await Promise.all([listScans(view, page), scanCounts()]);
  const pages = Math.max(1, Math.ceil(res.total / res.pageSize));
  const tab = (v: ScanView, label: string, n: number) =>
    <Link className={'btn sm' + (view === v ? '' : ' ghost')} href={`/review/scans?view=${v}`}>{label} ({n.toLocaleString('he-IL')})</Link>;
  return (
    <>
      <div className="page-head"><div><h1>סריקות ללא שיוך</h1>
        <p className="muted">סריקות שנמצאו בתיקיית רבידים בלי רשומה שמקשרת אותן ללקוח. המערכת קראה אותן (OCR) והציעה לקוח לפי ת.ז / מס' פוליסה / רכב / טלפון שמופיעים בסריקה.
          שיוך מוסיף את המסמך לתיק הלקוח באתר ויוצר כרטיס לתיוק ברבידים; מחיקה רק מסירה מהרשימה.</p></div></div>
      <div className="row" style={{ gap: 8, marginBottom: 14, flexWrap: 'wrap' }}>
        <Link className="btn ghost sm" href="/review">← פוליסות חיים לבדיקה</Link>
        <span style={{ width: 12 }} />
        {tab('suggested', '💡 עם הצעה', c.suggested)}
        {tab('unsuggested', 'ללא הצעה', c.open - c.suggested)}
        {tab('done', 'טופלו', c.done)}
        {pages > 1 && <span className="muted small" style={{ marginInlineStart: 'auto' }}>
          {page > 1 && <Link href={`/review/scans?view=${view}&page=${page - 1}`}>→ הקודם</Link>} עמוד {page} מתוך {pages}{' '}
          {page < pages && <Link href={`/review/scans?view=${view}&page=${page + 1}`}>הבא ←</Link>}</span>}
      </div>
      <ScanReview key={`${view}-${page}`} scans={res.rows as any} done={view === 'done'} />
    </>
  );
}
