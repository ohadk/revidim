// Tesseract OCR of a scan (Hebrew + English), run locally; shared by `npm run ocr` and `npm run scans`.
import { execFile } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import sharp from 'sharp';

const run = promisify(execFile);
const TESSDATA = resolve('.tessdata');

export async function ocrScan(path: string, MAX_PAGES = 4): Promise<{ pages: number; text: string; numbers: string[]; compact: string }> {
  const dir = mkdtempSync(join(tmpdir(), 'revidim-ocr-'));
  try {
    const meta = await sharp(path, { failOn: 'none' }).metadata();
    const pages = meta.pages ?? 1;
    let text = '';
    for (let i = 0; i < Math.min(pages, MAX_PAGES); i++) {
      const img = sharp(path, { page: i, failOn: 'none' });
      const m = await img.metadata();
      let h = m.height!;
      if (m.width === 1728 && h < 1400) h *= 2; // low-res fax: non-square pixels
      const scale = m.width! < 2400 ? 1.5 : 1;
      const png = join(dir, `p${i}.png`);
      await img.resize(Math.round(m.width! * scale), Math.round(h * scale), { fit: 'fill' }).greyscale().normalise().png().toFile(png);
      const { stdout } = await run('tesseract', [png, 'stdout', '-l', 'heb+eng', '--tessdata-dir', TESSDATA],
        { env: { ...process.env, OMP_THREAD_LIMIT: '1' }, maxBuffer: 20 * 1024 * 1024 });
      text += stdout + '\n';
    }
    // whole numbers: digit groups separated by a single space / dash / slash are joined (e.g. "1087 172 476")
    const runs = text.match(/\d+(?:[ \-/]\d+)*/g) ?? [];
    const numbers = [...new Set([...runs, ...runs.flatMap((r) => r.split(/[ \-/]/))]
      .map((x) => x.replace(/\D/g, '').replace(/^0+/, '')).filter((x) => x.length >= 6))];
    return { pages, text, numbers, compact: text.replace(/[\s\-/]+/g, '') };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

