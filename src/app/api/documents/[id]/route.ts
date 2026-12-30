import { existsSync, readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { q } from '../../../../lib/db';
import { tiffToPdf, isTiff, sourcePath, contentTypeFor } from '../../../../lib/documents';

export const runtime = 'nodejs';

/** GET /api/documents/:id — TIFF scans are converted to PDF on first request (cached). ?raw=1 returns the original file. */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const [doc] = await q<{ id: number; file_path: string | null; file_key: string }>(
    'SELECT id, file_path, file_key FROM documents WHERE id = $1', [Number(id)]);
  if (!doc?.file_path) return Response.json({ error: 'document file not found' }, { status: 404 });
  // The scans live on the agency PC. Where they aren't available (e.g. a hosted test copy), say so clearly.
  let available = false;
  try { available = !!process.env.REVIDIM_ROOT && existsSync(sourcePath(doc.file_path)); } catch { available = false; }
  if (!available) {
    return new Response(`<!doctype html><html lang="he" dir="rtl"><meta charset="utf-8"><body style="font-family:system-ui,sans-serif;display:grid;place-items:center;height:90vh;margin:0;color:#4b5563;text-align:center"><div><div style="font-size:40px">📄</div><p style="font-size:17px;font-weight:600;margin:8px 0">הקובץ אינו זמין בגרסה זו</p><p style="margin:0">הסריקות נשמרות במחשב הסוכנות ויסונכרנו בהמשך.</p></div></body></html>`,
      { status: 404, headers: { 'content-type': 'text/html; charset=utf-8' } });
  }
  const raw = new URL(req.url).searchParams.get('raw') === '1';
  const download = new URL(req.url).searchParams.get('download') === '1';
  try {
    if (isTiff(doc.file_path) && !raw) {
      const pdf = await tiffToPdf(doc.id, doc.file_path);
      return new Response(new Uint8Array(pdf), { headers: { 'content-type': 'application/pdf',
        'content-disposition': `${download ? 'attachment' : 'inline'}; filename="${doc.file_key}.pdf"` } });
    }
    const buf = readFileSync(sourcePath(doc.file_path));
    const name = basename(doc.file_path);
    return new Response(new Uint8Array(buf), { headers: { 'content-type': contentTypeFor(doc.file_path),
      'content-disposition': `${download || !/\.pdf$/i.test(name) ? 'attachment' : 'inline'}; filename*=UTF-8''${encodeURIComponent(name)}` } });
  } catch (e) {
    return Response.json({ error: 'conversion failed', detail: String(e) }, { status: 500 });
  }
}
