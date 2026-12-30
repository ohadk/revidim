import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, extname, resolve } from 'node:path';
import sharp from 'sharp';
import { deflateSync } from 'node:zlib';
import { PDFDict, PDFDocument, PDFRawStream, concatTransformationMatrix, drawObject, popGraphicsState, pushGraphicsState } from 'pdf-lib';
import { readTiff, type TiffPage } from './tiff';

const ROOT = process.env.REVIDIM_ROOT!;
const CACHE = resolve(process.env.CACHE_DIR ?? './cache', 'pdf');

export function sourcePath(relPath: string) {
  const p = resolve(ROOT, relPath);
  if (!p.startsWith(resolve(ROOT) + '/')) throw new Error('path escapes REVIDIM_ROOT');
  return p;
}

/** Convert a (multi-page) TIFF to PDF. `input` is a path relative to REVIDIM_ROOT or the file's bytes.
 *  Bilevel scans (all but a handful of Revidim's) are decoded once natively, packed to 1 bit per pixel and deflated as one
 *  image per page — tens of milliseconds a page, readable by every PDF viewer. Colour / greyscale pages become JPEG.
 *  Cached on disk by document id unless `cache` is false (the hosted copy never writes decrypted files to disk). */
export async function tiffToPdf(docId: number, input: string | Buffer, cache = true): Promise<Buffer> {
  const cached = join(CACHE, `${docId}.pdf`);
  if (cache && existsSync(cached)) return readFileSync(cached);
  const bytes = typeof input === 'string' ? readFileSync(sourcePath(input)) : input;
  let tags: TiffPage[] = [];
  try { tags = readTiff(bytes); } catch { tags = []; }
  const count = tags.length || (await sharp(bytes, { failOn: 'none' }).metadata()).pages || 1;
  const pdf = await PDFDocument.create();
  for (let i = 0; i < count; i++) await addPage(pdf, bytes, i, tags[i] ?? null);
  const out = Buffer.from(await pdf.save());
  if (cache) { mkdirSync(CACHE, { recursive: true }); writeFileSync(cached, out); }
  return out;
}

/** Page size in PDF points from the scan's own resolution (faxes have non-square pixels, e.g. 204×98 dpi). */
function pageSize(width: number, height: number, t: TiffPage | null, density?: number) {
  const unit = t?.resUnit === 3 ? 2.54 : 1; // resolution per cm → per inch
  let xd = (t?.xRes ?? density ?? 0) * unit, yd = (t?.yRes ?? density ?? 0) * unit;
  if (xd < 50) xd = yd >= 50 ? yd : 200;
  if (yd < 50) yd = xd;
  if (!t?.yRes && width === 1728 && height < 1400) yd = xd / 2; // fax without resolution tags
  return [(width / xd) * 72, (height / yd) * 72] as const;
}

async function addPage(pdf: PDFDocument, bytes: Buffer, i: number, t: TiffPage | null) {
  const bilevel = t ? t.bitsPerSample === 1 && t.samplesPerPixel === 1 : false;
  if (bilevel) {
    const { data, info } = await sharp(bytes, { page: i, failOn: 'none' }).toColourspace('b-w').raw().toBuffer({ resolveWithObject: true });
    const { width, height } = info;
    const rowBytes = (width + 7) >> 3;
    const bits = Buffer.alloc(rowBytes * height); // 1 = white (DeviceGray)
    for (let y = 0, src = 0; y < height; y++) {
      const row = y * rowBytes;
      for (let x = 0; x < width; x++, src++) if (data[src] >= 128) bits[row + (x >> 3)] |= 0x80 >> (x & 7);
    }
    const dict = pdf.context.obj({ Type: 'XObject', Subtype: 'Image', Width: width, Height: height, ColorSpace: 'DeviceGray',
      BitsPerComponent: 1, Filter: 'FlateDecode' });
    const ref = pdf.context.register(PDFRawStream.of(dict as PDFDict, deflateSync(bits, { level: 6 })));
    const [W, H] = pageSize(width, height, t);
    const page = pdf.addPage([W, H]);
    const name = page.node.newXObject('Im', ref);
    page.pushOperators(pushGraphicsState(), concatTransformationMatrix(W, 0, 0, H, 0, 0), drawObject(name), popGraphicsState());
    return;
  }
  const img = sharp(bytes, { page: i, failOn: 'none' });
  const m = await img.metadata();
  const jpg = await img.flatten({ background: '#ffffff' }).jpeg({ quality: 82 }).toBuffer();
  const [W, H] = pageSize(m.width!, m.height!, t, m.density);
  pdf.addPage([W, H]).drawImage(await pdf.embedJpg(jpg), { x: 0, y: 0, width: W, height: H });
}

export const isTiff = (p: string) => /\.tiff?$/i.test(p);
export function contentTypeFor(p: string) {
  const ext = extname(p).toLowerCase();
  return ({ '.pdf': 'application/pdf', '.doc': 'application/msword', '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    '.gif': 'image/gif', '.tif': 'image/tiff', '.tiff': 'image/tiff', '.jpg': 'image/jpeg', '.png': 'image/png' } as Record<string, string>)[ext] ?? 'application/octet-stream';
}
