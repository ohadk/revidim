// Minimal dBase III reader for Revidim tables (Windows-1255 Hebrew, Delphi null date 1899-12-30).
import { readFileSync } from 'node:fs';

export type DbfField = { name: string; type: string; length: number; decimals: number };
export type DbfRow = Record<string, string> & { _deleted?: never };
export type DbfRecord = { deleted: boolean; values: Record<string, string>; memos: Record<string, Buffer> };

const decoder = new TextDecoder('windows-1255');

export function readDbf(path: string): { fields: DbfField[]; records: DbfRecord[] } {
  const buf = readFileSync(path);
  const count = buf.readUInt32LE(4);
  const headerLen = buf.readUInt16LE(8);
  const recordLen = buf.readUInt16LE(10);

  const fields: DbfField[] = [];
  for (let off = 32; off < headerLen - 1 && buf[off] !== 0x0d; off += 32) {
    const nameBytes = buf.subarray(off, off + 11);
    const nul = nameBytes.indexOf(0);
    fields.push({
      name: nameBytes.subarray(0, nul === -1 ? 11 : nul).toString('latin1'),
      type: String.fromCharCode(buf[off + 11]),
      length: buf[off + 16],
      decimals: buf[off + 17],
    });
  }

  const records: DbfRecord[] = [];
  for (let i = 0; i < count; i++) {
    const start = headerLen + i * recordLen;
    if (start + recordLen > buf.length) break; // truncated file
    const deleted = buf[start] === 0x2a; // '*'
    let pos = start + 1;
    const values: Record<string, string> = {};
    const memos: Record<string, Buffer> = {};
    for (const f of fields) {
      const raw = buf.subarray(pos, pos + f.length);
      pos += f.length;
      if (f.type === 'M') memos[f.name] = raw;
      values[f.name] = (f.type === 'C' || f.type === 'M' ? decoder.decode(raw) : raw.toString('latin1'))
        .replace(/\0/g, '')
        .trim();
    }
    records.push({ deleted, values, memos });
  }
  return { fields, records };
}

// ---------- value parsers ----------
export function str(v: string | undefined): string | null {
  if (v == null) return null;
  const s = v.trim();
  return s === '' ? null : s;
}

export function num(v: string | undefined): number | null {
  const s = str(v);
  if (s == null) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

export function int(v: string | undefined): number | null {
  const n = num(v);
  return n == null ? null : Math.trunc(n);
}

/** non-zero int, else null (Revidim uses 0 for "none") */
export function code(v: string | undefined): number | null {
  const n = int(v);
  return n ? n : null;
}

export function bool(v: string | undefined): boolean | null {
  const s = str(v)?.toUpperCase();
  if (s === 'T' || s === 'Y') return true;
  if (s === 'F' || s === 'N') return false;
  return null;
}

/** 'YYYYMMDD' → 'YYYY-MM-DD'; null for empty / Delphi zero-date 18991230 / invalid */
export function date(v: string | undefined): string | null {
  const s = str(v);
  if (!s || !/^\d{8}$/.test(s) || s === '18991230') return null;
  const y = +s.slice(0, 4), m = +s.slice(4, 6), d = +s.slice(6, 8);
  if (y < 1900 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCMonth() !== m - 1) return null; // e.g. Feb 30
  return `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`;
}

/** drop empty / zero / null-date values so `raw` stays readable */
export function compactRaw(values: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(values)) {
    if (v === '' || v === '18991230' || /^0+(\.0+)?$/.test(v) || v === 'F') continue;
    out[k] = v;
  }
  return out;
}

// ---------- SIx memo files (.SMT) ----------
// Header: uint32 LE next free block, uint32 LE block size (64), then "SIxMemo".
// A memo field in the .DBF is 10 binary bytes: uint16 type, uint32 LE byte length, uint32 LE start block.
// All-spaces means no memo; type 0 / length 0 means an empty memo.
export function openSmt(path: string): { buf: Buffer; blockSize: number } | null {
  let buf: Buffer;
  try { buf = readFileSync(path); } catch { return null; }
  if (buf.subarray(8, 15).toString('latin1') !== 'SIxMemo') return null;
  return { buf, blockSize: buf.readUInt32LE(4) || 64 };
}

export function readMemo(smt: { buf: Buffer; blockSize: number } | null, ptr: Buffer | undefined): string | null {
  if (!smt || !ptr || ptr.length < 10 || ptr.every((b) => b === 0x20 || b === 0)) return null;
  const len = ptr.readUInt32LE(2);
  const start = ptr.readUInt32LE(6) * smt.blockSize;
  if (!len || start <= 0 || start + len > smt.buf.length || len > 1_000_000) return null;
  const text = decoder.decode(smt.buf.subarray(start, start + len))
    .replace(/\0/g, '').replace(/\r\n?/g, '\n').replace(/[ \t]+\n/g, '\n').trim();
  return text || null;
}
