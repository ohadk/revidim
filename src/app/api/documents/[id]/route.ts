import { existsSync, readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { q } from '../../../../lib/db';
import { tiffToPdf, isTiff, sourcePath, contentTypeFor } from '../../../../lib/documents';
import { getDecrypted, storageConfigured } from '../../../../lib/filestore';

export const runtime = 'nodejs';
export const maxDuration = 60;

/** GET /api/documents/:id — TIFF scans are converted to PDF on first request (cached). ?raw=1 returns the original file. */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const [doc] = await q<{ id: number; file_path: string | null; file_key: string }>(
    'SELECT id, file_path, file_key FROM documents WHERE id = $1', [Number(id)]);
  if (!doc?.file_path) return Response.json({ error: 'document file not found' }, { status: 404 });
  // Local copy (agency PC / this Mac) first; otherwise the encrypted copy in file storage (hosted app).
  let local = false;
  try { local = !!process.env.REVIDIM_ROOT && existsSync(sourcePath(doc.file_path)); } catch { local = false; }
  let bytes: Buffer | null = null;
  if (!local && storageConfigured()) {
    try { bytes = await getDecrypted(doc.file_path); }
    catch (e) { return Response.json({ error: 'storage error', detail: String(e).slice(0, 200) }, { status: 502 }); }
  }
  if (!local && !bytes) {
    return new Response(`<!doctype html><html lang="he" dir="rtl"><meta charset="utf-8"><body style="font-family:system-ui,sans-serif;display:grid;place-items:center;height:90vh;margin:0;color:#4b5563;text-align:center"><div><div style="font-size:40px">📄</div><p style="font-size:17px;font-weight:600;margin:8px 0">הקובץ עדיין לא הועלה לענן</p><p style="margin:0">הסריקות של לקוחות פעילים הועלו; שאר הקבצים יועלו בהמשך.</p></div></body></html>`,
      { status: 404, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } });
  }
  const raw = new URL(req.url).searchParams.get('raw') === '1';
  const download = new URL(req.url).searchParams.get('download') === '1';
  try {
    if (isTiff(doc.file_path) && !raw) {
      const pdf = bytes ? await tiffToPdf(doc.id, bytes, false) : await tiffToPdf(doc.id, doc.file_path);
      return new Response(new Uint8Array(pdf), { headers: { 'content-type': 'application/pdf',
        'content-disposition': `${download ? 'attachment' : 'inline'}; filename="${doc.file_key}.pdf"` } });
    }
    const buf = bytes ?? readFileSync(sourcePath(doc.file_path));
    const name = basename(doc.file_path);
    return new Response(new Uint8Array(buf), { headers: { 'content-type': contentTypeFor(doc.file_path),
      'content-disposition': `${download || !/\.pdf$/i.test(name) ? 'attachment' : 'inline'}; filename*=UTF-8''${encodeURIComponent(name)}` } });
  } catch (e) {
    return Response.json({ error: 'conversion failed', detail: String(e) }, { status: 500 });
  }
}
