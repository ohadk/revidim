import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, extname, resolve } from 'node:path';
import sharp from 'sharp';
import { PDFDocument } from 'pdf-lib';

const ROOT = process.env.REVIDIM_ROOT!;
const CACHE = resolve(process.env.CACHE_DIR ?? './cache', 'pdf');

export function sourcePath(relPath: string) {
  const p = resolve(ROOT, relPath);
  if (!p.startsWith(resolve(ROOT) + '/')) throw new Error('path escapes REVIDIM_ROOT');
  return p;
}

/** Convert a (multi-page) TIFF to PDF. `input` is a path relative to REVIDIM_ROOT or the file's bytes.
 *  Cached on disk by document id unless `cache` is false (the hosted copy never writes decrypted files to disk). */
export async function tiffToPdf(docId: number, input: string | Buffer, cache = true): Promise<Buffer> {
  const cached = join(CACHE, `${docId}.pdf`);
  if (cache && existsSync(cached)) return readFileSync(cached);
  const src = typeof input === 'string' ? sourcePath(input) : input;
  const meta = await sharp(src, { failOn: 'none' }).metadata();
  const pages = meta.pages ?? 1;
  const pdf = await PDFDocument.create();
  for (let i = 0; i < pages; i++) {
    const img = sharp(src, { page: i, failOn: 'none' });
    const m = await img.metadata();
    const png = await img.toColourspace('b-w').png({ compressionLevel: 9, palette: true, colours: 2 }).toBuffer()
      .catch(() => sharp(src, { page: i, failOn: 'none' }).png().toBuffer()); // colour scans
    const dpi = m.density && m.density > 50 ? m.density : 200;
    let w = (m.width! / dpi) * 72, h = (m.height! / dpi) * 72;
    if (m.width === 1728 && m.height! < 1400) h *= 2; // low-res fax: non-square pixels (204x98 dpi)
    const embedded = await pdf.embedPng(png);
    pdf.addPage([w, h]).drawImage(embedded, { x: 0, y: 0, width: w, height: h });
  }
  const out = Buffer.from(await pdf.save());
  if (cache) { mkdirSync(CACHE, { recursive: true }); writeFileSync(cached, out); }
  return out;
}

export const isTiff = (p: string) => /\.tiff?$/i.test(p);
export function contentTypeFor(p: string) {
  const ext = extname(p).toLowerCase();
  return ({ '.pdf': 'application/pdf', '.doc': 'application/msword', '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    '.gif': 'image/gif', '.tif': 'image/tiff', '.tiff': 'image/tiff', '.jpg': 'image/jpeg', '.png': 'image/png' } as Record<string, string>)[ext] ?? 'application/octet-stream';
}
