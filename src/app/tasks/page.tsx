import Link from 'next/link';
import { listTasks } from '../../lib/tasks';
import TaskCard from '../../components/TaskCard';
import { q } from '../../lib/db';

export const dynamic = 'force-dynamic';

export default async function TasksPage({ searchParams }: { searchParams: Promise<{ view?: string; customer?: string }> }) {
  const sp = await searchParams;
  const view = sp.view === 'closed' ? 'closed' : 'open';
  const lak = Number(sp.customer) || undefined;
  const tasks = await listTasks(view, lak);
  const [hb] = await q<{ last_seen: string | null; last_push: string | null }>(`SELECT max(last_seen)::text last_seen, max(last_push)::text last_push FROM agent_heartbeat`);
  const qs = (v: string) => `/tasks?view=${v}${lak ? `&customer=${lak}` : ''}`;
  return (
    <>
      <div className="page-head">
        <div><h1>עדכונים לרבידים</h1>
          <p className="muted">שינויים שנעשו באתר. הם <b>לא</b> נכתבים לרבידים אוטומטית — הזינו אותם ברבידים וסמנו "הוזן ברבידים".
            הסנכרון הבא (כל 5 דקות) יביא את הנתון המעודכן מרבידים.</p></div>
      </div>
      <div className="row" style={{ gap: 8, margin: '4px 0 16px', flexWrap: 'wrap' }}>
        <Link className={'btn sm' + (view === 'open' ? '' : ' ghost')} href={qs('open')}>פתוחים</Link>
        <Link className={'btn sm' + (view === 'closed' ? '' : ' ghost')} href={qs('closed')}>טופלו</Link>
        {lak && <Link className="pill tone-blue" href={`/tasks?view=${view}`}>לקוח {lak} ✕</Link>}
        <span className="muted small" style={{ marginInlineStart: 'auto' }}>
          {hb?.last_seen ? `מחשב המשרד התחבר לאחרונה ${new Date(hb.last_seen).toLocaleString('he-IL', { dateStyle: 'short', timeStyle: 'short' })}` : 'מחשב המשרד עדיין לא התחבר'}</span>
      </div>
      {tasks.length ? <div className="task-list">{tasks.map((t) => <TaskCard key={t.id} t={t} />)}</div>
        : <div className="card empty-state" style={{ padding: 40 }}>{view === 'open' ? '🎉 אין עדכונים שממתינים להזנה ברבידים' : 'עדיין לא טופלו עדכונים'}</div>}
    </>
  );
}
