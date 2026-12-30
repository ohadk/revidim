// Minimal TIFF reader: page (IFD) metadata and raw strip data, so fax scans (CCITT G3/G4) can go into a PDF as-is.
export type TiffPage = {
  width: number; height: number; bitsPerSample: number; samplesPerPixel: number; compression: number; photometric: number;
  fillOrder: number; rowsPerStrip: number; t4Options: number; xRes: number | null; yRes: number | null; resUnit: number;
  strips: Buffer[];
};

export function readTiff(buf: Buffer): TiffPage[] {
  const le = buf.toString('latin1', 0, 2) === 'II';
  if (!le && buf.toString('latin1', 0, 2) !== 'MM') throw new Error('not a TIFF');
  const u16 = (o: number) => (le ? buf.readUInt16LE(o) : buf.readUInt16BE(o));
  const u32 = (o: number) => (le ? buf.readUInt32LE(o) : buf.readUInt32BE(o));
  if (u16(2) !== 42) throw new Error('not a classic TIFF');
  const pages: TiffPage[] = [];
  const seen = new Set<number>();
  for (let ifd = u32(4); ifd && !seen.has(ifd) && ifd + 2 <= buf.length && pages.length < 500; ) {
    seen.add(ifd);
    const n = u16(ifd);
    const tags = new Map<number, number[]>();
    for (let i = 0; i < n; i++) {
      const e = ifd + 2 + i * 12;
      const tag = u16(e), type = u16(e + 2), count = u32(e + 4);
      const size = ({ 1: 1, 3: 2, 4: 4, 5: 8 } as Record<number, number>)[type] ?? 0;
      if (!size) continue;
      const at = size * count <= 4 ? e + 8 : u32(e + 8);
      const vals: number[] = [];
      for (let k = 0; k < count && at + (k + 1) * size <= buf.length; k++) {
        const o = at + k * size;
        vals.push(type === 1 ? buf[o] : type === 3 ? u16(o) : type === 4 ? u32(o) : u32(o) / (u32(o + 4) || 1));
      }
      tags.set(tag, vals);
    }
    const g = (t: number, d: number) => tags.get(t)?.[0] ?? d;
    const offsets = tags.get(273) ?? [], counts = tags.get(279) ?? [];
    const height = g(257, 0);
    pages.push({
      width: g(256, 0), height, bitsPerSample: g(258, 1), samplesPerPixel: g(277, 1), compression: g(259, 1),
      photometric: g(262, 0), fillOrder: g(266, 1), rowsPerStrip: Math.min(g(278, height), height), t4Options: g(292, 0),
      xRes: tags.get(282)?.[0] ?? null, yRes: tags.get(283)?.[0] ?? null, resUnit: g(296, 2),
      strips: offsets.map((o, i) => buf.subarray(o, o + (counts[i] ?? 0))),
    });
    ifd = u32(ifd + 2 + n * 12);
  }
  return pages;
}
