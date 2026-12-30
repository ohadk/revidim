import { existsSync } from 'node:fs';
import { getScan } from '../../../../../lib/scans';
import { tiffToPdf, sourcePath } from '../../../../../lib/documents';
import { getDecrypted, storageConfigured } from '../../../../../lib/filestore';

export const runtime = 'nodejs';

/** GET /api/scans/:id/file — the scan as PDF (local file on the Mac / agency PC, else the encrypted copy in storage). */
export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const s = await getScan(Number((await params).id));
  if (!s) return Response.json({ error: 'not found' }, { status: 404 });
  let local = false;
  try { local = !!process.env.REVIDIM_ROOT && existsSync(sourcePath(s.file_path)); } catch { local = false; }
  const bytes = !local && storageConfigured() ? await getDecrypted(s.file_path) : null;
  if (!local && !bytes) return Response.json({ error: 'הקובץ עדיין לא הועלה לענן' }, { status: 404 });
  const pdf = bytes ? await tiffToPdf(-s.id, bytes, false) : await tiffToPdf(-s.id, s.file_path);
  return new Response(new Uint8Array(pdf), { headers: { 'content-type': 'application/pdf', 'content-disposition': `inline; filename="scan-${s.id}.pdf"` } });
}
