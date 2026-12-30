import { q } from '../../lib/db';

export const dynamic = 'force-dynamic';

export default async function ExportPage() {
  const [last] = await q(`SELECT finished_at, stats FROM import_runs WHERE finished_at IS NOT NULL ORDER BY id DESC LIMIT 1`);
  const row = (path: string, label: string, note: string) => (
    <tr><td><a href={path}><b>{label}</b></a></td><td className="muted small">{note}</td><td><code>{path}</code></td></tr>);
  return (
    <>
      <div className="page-head"><div><h1>ייצוא ו-API</h1>
        <p>סנכרון אחרון מרבידים: {last ? new Date(last.finished_at).toLocaleString('he-IL') : 'לא בוצע'} · לסנכרון מחדש: <code>npm run import</code> (סימוני הבדיקה נשמרים)</p></div></div>

      <div className="card" style={{ marginBottom: 16 }}>
        <div className="card-head"><h2>הורדת קבצים</h2></div>
        <div className="card-pad muted small" style={{ paddingBottom: 0 }}>
          כל ייצוא מקבל את אותם מסננים כמו רשימת הלקוחות: <code>status</code> (active / needs_check / inactive), <code>type</code> (elementary / life / pension),
          <code>activeType</code>, <code>subtype</code>, <code>company</code>, <code>activeSince=YYYY-MM-DD</code>, <code>q</code>, <code>includeDeleted=1</code>.
          הכפתורים בעמוד הלקוחות מייצאים את הסינון הנוכחי.</div>
        <div className="table-wrap"><table>
          <thead><tr><th>קובץ</th><th>תוכן</th><th>כתובת</th></tr></thead>
          <tbody>
            {row('/api/export/workbook', 'Excel – כל הגיליונות', 'לקוחות, פוליסות אלמנטריות, חיים ופנסיה, תביעות, הערות, מסמכים, מיילים ופקסים')}
            {row('/api/export/customers', 'לקוחות (CSV)', 'שורה ללקוח: סטטוס, סוגי מוצרים, פרטי קשר, פוליסות פעילות')}
            {row('/api/export/policies', 'פוליסות אלמנטריות (CSV)', 'שורה לפוליסה, כולל סטטוס וחידוש')}
            {row('/api/export/life_policies', 'חיים ופנסיה (CSV)', 'שורה לפוליסה עם הכיסויים וסטטוס הבדיקה')}
            {row('/api/export/claims', 'תביעות (CSV)', '')}
            {row('/api/export/documents', 'מסמכים (CSV)', 'כולל קישור לכל קובץ (PDF)')}
            {row('/api/export/notes', 'הערות (CSV)', '')}
            {row('/api/export/communications', 'מיילים ופקסים (CSV)', 'כולל תוכן ההודעה')}
            {row('/api/export/dump', 'JSON מלא (NDJSON)', 'מסמך מלא לכל לקוח – לייבוא למערכת אחרת')}
            {row('/api/export/customers?status=active&format=json', 'לקוחות פעילים (JSON)', 'אפשר להוסיף format=json לכל טבלה')}
          </tbody></table></div>
      </div>

      <div className="card">
        <div className="card-head"><h2>REST API לאינטגרציה</h2></div>
        <div className="card-pad stack" style={{ gap: 10 }}>
          <span className="muted small">אימות: <code>Authorization: Bearer $API_TOKEN</code> (מוגדר ב-<code>.env.local</code>) או שם משתמש וסיסמה.</span>
          <div className="table-wrap"><table><tbody>
            <tr><td><code>GET /api/customers?status=active&amp;type=pension&amp;page=1&amp;pageSize=100</code></td><td>רשימת לקוחות עם דפדוף</td></tr>
            <tr><td><code>GET /api/customers/:customerNumber</code></td><td>לקוח מלא: פוליסות + תוספות, חיים/פנסיה + כיסויים, תביעות, הערות, מסמכים, תכתובות</td></tr>
            <tr><td><code>GET /api/documents/:id</code></td><td>הקובץ כ-PDF (המרה בפעם הראשונה ושמירה במטמון); <code>?raw=1</code> לקובץ המקורי</td></tr>
            <tr><td><code>POST /api/policy-checks</code></td><td>סימון פוליסת חיים/פנסיה: <code>{'{"policy_key","verdict":"active|inactive|null","note"}'}</code></td></tr>
            <tr><td><code>GET /api/export/:table?format=json|csv</code></td><td>טבלה שטוחה</td></tr>
            <tr><td><code>GET /api/meta</code></td><td>חברות, סטטוסים, נתוני סנכרון</td></tr>
          </tbody></table></div>
          <pre className="code">{`curl -H "Authorization: Bearer $API_TOKEN" "http://localhost:3100/api/customers?status=active&type=life"`}</pre>
        </div>
      </div>
    </>
  );
}
