// Local page for the agency PC: http://127.0.0.1:4310 — status, "sync now", and first-time setup.
// Listens on localhost only. Shows counts and times, never customer data.
import { createServer, type IncomingMessage } from 'node:http';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { status } from './sync.ts';
import { loadConfig, openConnection, protectSecrets, saveConfig } from './config.ts';

export const PORT = Number(process.env.REVIDIM_SYNC_PORT ?? 4310);

const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString('he-IL') : '—');
const n = (x: number) => x.toLocaleString('he-IL');

const STYLE = `<style>
*{box-sizing:border-box}body{margin:0;font-family:"Segoe UI",system-ui,sans-serif;background:#f4f6f9;color:#1f2937}
.wrap{max-width:760px;margin:32px auto;padding:0 16px}h1{font-size:22px;margin:0 0 4px}.sub{color:#6b7280;margin:0 0 20px}
.card{background:#fff;border-radius:14px;box-shadow:0 1px 3px #0001;padding:20px;margin-bottom:16px}
.row{display:flex;gap:12px;flex-wrap:wrap}.stat{flex:1;min-width:150px;background:#f8fafc;border-radius:10px;padding:12px}
.stat b{display:block;font-size:22px}.stat span{color:#6b7280;font-size:13px}
.pill{display:inline-block;padding:4px 12px;border-radius:99px;font-weight:600;font-size:14px}
.ok{background:#dcfce7;color:#166534}.run{background:#dbeafe;color:#1e40af}.bad{background:#fee2e2;color:#991b1b}.wait{background:#f3f4f6;color:#374151}
.bar{height:10px;background:#e5e7eb;border-radius:99px;overflow:hidden;margin-top:8px}.bar i{display:block;height:100%;background:#2563eb}
button,.btn{background:#2563eb;color:#fff;border:0;border-radius:10px;padding:10px 18px;font-size:15px;cursor:pointer;font-family:inherit}
label{display:block;font-weight:600;margin:14px 0 6px}input,textarea{width:100%;padding:10px;border:1px solid #d1d5db;border-radius:8px;font-size:15px;font-family:inherit}
.log{font-family:Consolas,monospace;font-size:12px;color:#4b5563;max-height:260px;overflow:auto;white-space:pre-wrap;direction:rtl}
.err{color:#991b1b;background:#fef2f2;border-radius:8px;padding:10px;margin-top:10px}.hint{color:#6b7280;font-size:13px;margin-top:4px}
</style>`;
const page = (title: string, body: string, refresh = false) => `<!doctype html><html lang="he" dir="rtl"><head><meta charset="utf-8">
<title>${title}</title>${refresh ? '<meta http-equiv="refresh" content="10">' : ''}${STYLE}</head><body><div class="wrap">${body}</div></body></html>`;

function statusPage() {
  const s = status;
  const pill = s.state === 'syncing' ? `<span class="pill run">⟳ מסנכרן</span>`
    : s.state === 'error' ? `<span class="pill bad">⚠ תקלה</span>`
    : s.state === 'idle' ? `<span class="pill ok">✓ מסונכרן</span>` : `<span class="pill wait">מתחיל…</span>`;
  const pct = s.files.total ? Math.round((s.files.inCloud / s.files.total) * 100) : 0;
  return page('סנכרון רבידים', `
  <h1>סנכרון רבידים ← ענן</h1><p class="sub">הנתונים נשלחים מוצפנים כל 5 דקות. שינויים שנעשו באתר לא נכתבים לרבידים — הם מופיעים באתר כ"עדכונים לרבידים".</p>
  <div class="card"><div class="row" style="align-items:center;justify-content:space-between">
    <div>${pill} <span style="margin-inline-start:8px;color:#4b5563">${esc(s.step)}</span></div>
    <form method="post" action="/sync-now"><button ${s.state === 'syncing' ? 'disabled' : ''}>סנכרן עכשיו</button></form></div>
    ${s.lastError ? `<div class="err">${esc(s.lastError)}</div>` : ''}
    <div class="row" style="margin-top:16px">
      <div class="stat"><b>${when(s.lastOkAt)}</b><span>סנכרון מוצלח אחרון</span></div>
      <div class="stat"><b>${when(s.nextAt)}</b><span>הסנכרון הבא</span></div>
      <div class="stat"><b>${n(s.customers)}</b><span>לקוחות · ${n(s.lastChanged)} השתנו בסבב האחרון</span></div>
    </div></div>
  <div class="card"><b>סריקות בענן</b> — ${n(s.files.inCloud)} מתוך ${n(s.files.total)} (${pct}%)
    <div class="bar"><i style="width:${pct}%"></i></div>
    <div class="hint">${s.files.pending ? `${n(s.files.pending)} ממתינים להעלאה (מועלים ברקע, כמה דקות בכל סבב)` : 'כל הסריקות הועלו'}${s.files.failed ? ` · ${n(s.files.failed)} נכשלו וינוסו שוב` : ''}</div></div>
  <div class="card"><b>עדכונים מהאתר שממתינים להזנה ברבידים:</b> ${s.cloud.openTasks ?? '—'}
    ${loadConfig() ? `<div class="hint"><a href="${esc(loadConfig()!.cloudUrl)}/tasks" target="_blank">פתיחת העדכונים באתר ←</a></div>` : ''}</div>
  <div class="card"><b>יומן</b><div class="log">${s.log.map(esc).join('\n') || '—'}</div></div>
  <p class="hint">גרסה ${esc(s.version)} · תיקיית רבידים: ${esc(loadConfig()?.revidimRoot)}</p>`, true);
}

function setupPage(error = '', values: Record<string, string> = {}) {
  return page('הגדרת סנכרון רבידים', `
  <h1>הגדרת סנכרון רבידים</h1><p class="sub">פעם אחת בלבד. אחרי השמירה הסנכרון רץ לבד, גם אחרי הפעלה מחדש של המחשב.</p>
  <form class="card" method="post" action="/setup" enctype="application/x-www-form-urlencoded">
    <label>תיקיית רבידים</label>
    <input name="root" dir="ltr" value="${esc(values.root ?? guessRoot())}" placeholder="C:\\RVIDIM">
    <div class="hint">התיקייה שמכילה את rtwinba ו-rtpic. (אם רבידים נמצא על שרת, כתבו נתיב רשת מלא, למשל \\\\SERVER\\RVIDIM)</div>
    <label>קובץ חיבור</label>
    <input type="file" accept=".revidim,.json,.txt" onchange="this.files[0].text().then(t=>document.getElementById('code').value=t)">
    <textarea id="code" name="code" rows="3" dir="ltr" placeholder="או הדביקו כאן את תוכן הקובץ" style="margin-top:8px;font-size:12px">${esc(values.code)}</textarea>
    <label>סיסמת החיבור</label>
    <input name="password" type="password" autocomplete="off">
    <div class="hint">הסיסמה נמסרת בנפרד מהקובץ (בטלפון).</div>
    ${error ? `<div class="err">${esc(error)}</div>` : ''}
    <div style="margin-top:18px"><button>שמירה והתחלת סנכרון</button></div>
  </form>`);
}

function guessRoot() {
  for (const p of ['C:\\RVIDIM', 'C:\\REVIDIM', 'D:\\RVIDIM', 'C:\\rtwin', 'C:\\']) if (existsSync(join(p, 'rtwinba', 'db1'))) return p;
  return '';
}

const readBody = (req: IncomingMessage) => new Promise<URLSearchParams>((res, rej) => {
  let b = ''; req.on('data', (c) => { b += c; if (b.length > 1e6) req.destroy(); }); req.on('end', () => res(new URLSearchParams(b))); req.on('error', rej);
});

export function startServer(hooks: { syncNow: () => void; configured: () => void }) {
  createServer(async (req, res) => {
    const html = (code: number, body: string) => { res.writeHead(code, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }); res.end(body); };
    // only same-origin form posts (a web page elsewhere can't trigger setup / sync)
    if (req.method === 'POST' && req.headers.origin && !/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(req.headers.origin)) return html(403, 'forbidden');
    const url = new URL(req.url ?? '/', 'http://localhost');
    const cfg = loadConfig();
    if (url.pathname === '/api/status') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify(status)); }
    if (url.pathname === '/setup' && req.method === 'POST') {
      if (cfg) return html(409, page('כבר מוגדר', '<div class="card">הסנכרון כבר מוגדר. כדי להגדיר מחדש, הסירו והתקינו מחדש.</div>'));
      const f = await readBody(req);
      const values = { root: (f.get('root') ?? '').trim(), code: f.get('code') ?? '' };
      if (!existsSync(join(values.root, 'rtwinba', 'db1'))) return html(400, setupPage('לא נמצאה תיקיית rtwinba\\db1 בתוך התיקייה שנבחרה', values));
      try {
        const conn = openConnection(values.code, f.get('password') ?? '');
        saveConfig({ cloudUrl: conn.cloudUrl, agentName: conn.agentName, revidimRoot: values.root, intervalMin: 5, secrets: protectSecrets(conn.secrets) });
      } catch (e: any) {
        return html(400, setupPage(e?.message?.includes('JSON') ? 'קובץ החיבור לא תקין' : String(e?.message ?? e), values));
      }
      hooks.configured();
      res.writeHead(303, { location: '/' }); return res.end();
    }
    if (url.pathname === '/sync-now' && req.method === 'POST') { hooks.syncNow(); res.writeHead(303, { location: '/' }); return res.end(); }
    if (url.pathname === '/') return html(200, cfg ? statusPage() : setupPage());
    html(404, 'not found');
  }).listen(PORT, '127.0.0.1');
}
