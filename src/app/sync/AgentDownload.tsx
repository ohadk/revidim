import { getPlainJson, storageConfigured } from '../../lib/filestore';
import { q } from '../../lib/db';

type Latest = { version: string; file: string; size: number; sha256: string; built_at: string };

/** "Install the sync app on the agency PC" card, with the latest published version and the PC's last contact. */
export default async function AgentDownload() {
  const latest = storageConfigured() ? await getPlainJson<Latest>('agent/latest.json') : null;
  const [hb] = await q<{ agent: string; version: string | null; last_seen: string; last_push: string | null; info: any }>(
    `SELECT agent, version, last_seen::text, last_push::text, info FROM agent_heartbeat ORDER BY last_seen DESC LIMIT 1`);
  const fmt = (s: string | null) => (s ? new Date(s).toLocaleString('he-IL', { dateStyle: 'short', timeStyle: 'short' }) : '—');
  const stale = hb && Date.now() - new Date(hb.last_seen).getTime() > 20 * 60_000;
  return (
    <div className="card card-pad" style={{ marginBottom: 16 }}>
      <div className="row" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 12 }}>
        <div>
          <h2 style={{ margin: 0 }}>תוכנת הסנכרון במחשב המשרד</h2>
          <p className="muted" style={{ margin: '4px 0 0' }}>שולחת את השינויים מרבידים לאתר כל 5 דקות, מוצפנים. לא כותבת לרבידים.</p>
        </div>
        {latest
          ? <a className="btn" href="/api/download/agent">⇩ הורדת התוכנה ל-Windows · גרסה {latest.version} ({(latest.size / 1e6).toFixed(0)}MB)</a>
          : <span className="muted">עדיין לא פורסמה גרסה</span>}
      </div>
      <div className="row small" style={{ gap: 18, marginTop: 12, flexWrap: 'wrap' }}>
        {hb ? <>
          <span className={`pill ${stale ? 'tone-amber' : 'tone-green'}`}>{stale ? '⚠ מחשב המשרד לא התחבר מעל 20 דקות' : '✓ מחשב המשרד מחובר'}</span>
          <span>חיבור אחרון: {fmt(hb.last_seen)}</span><span>שינוי אחרון שנשלח: {fmt(hb.last_push)}</span>
          <span>גרסה מותקנת: {hb.version ?? '—'}{latest && hb.version && hb.version !== latest.version ? ' (יש גרסה חדשה)' : ''}</span>
          {hb.info?.files && <span>סריקות: {Number(hb.info.files.inCloud).toLocaleString('he-IL')} מתוך {Number(hb.info.files.total).toLocaleString('he-IL')} בענן</span>}
        </> : <span className="muted">מחשב המשרד עדיין לא התחבר.</span>}
      </div>
      <details style={{ marginTop: 12 }}><summary className="small" style={{ cursor: 'pointer', color: 'var(--accent)' }}>איך מתקינים?</summary>
        <ol className="small" style={{ lineHeight: 1.9 }}>
          <li>במחשב שבו רבידים מותקן: מורידים את הקובץ ומריצים (אם Windows מציג "Windows protected your PC" ← "More info" ← "Run anyway").</li>
          <li>בוחרים תיקיית התקנה וממשיכים. בסוף נפתח דף ההגדרה בדפדפן.</li>
          <li>בדף ההגדרה: בוחרים את תיקיית רבידים (זו שמכילה rtwinba ו-rtpic), טוענים את <b>קובץ החיבור</b> ומקלידים את <b>סיסמת החיבור</b> — שניהם מתקבלים בנפרד ממי שהקים את המערכת.</li>
          <li>זהו. התוכנה עולה לבד עם המחשב. הסטטוס בקיצור הדרך "סנכרון רבידים" בשולחן העבודה.</li>
        </ol>
        {latest && <div className="muted small ltr" style={{ wordBreak: 'break-all' }}>SHA-256 {latest.sha256}</div>}
      </details>
    </div>
  );
}
