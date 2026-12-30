// Encrypted file storage (Backblaze B2 / any S3-compatible bucket) for document scans.
//
// Envelope encryption, done before upload:
//   - every file gets its own random 256-bit data key (DEK) and is encrypted with AES-256-GCM;
//   - the DEK is encrypted ("wrapped") with a key-encryption key derived from DATA_KEY (HKDF, separate purpose);
//   - the object name is an HMAC of the original path, so the bucket reveals neither content nor file names;
//   - the object name is bound into the ciphertext (AAD), so objects can't be swapped between names.
// Object layout: "RVF1" | wrapIv(12) | wrappedDek(32) | wrapTag(16) | iv(12) | tag(16) | ciphertext
// The bucket is private and also has Backblaze server-side encryption on top of this.
import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes } from 'node:crypto';
import { GetObjectCommand, HeadObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';

const MAGIC = Buffer.from('RVF1');

let k: { kek: Buffer; name: Buffer } | null = null;
function keys() {
  if (k) return k;
  const raw = process.env.DATA_KEY;
  if (!raw) throw new Error('DATA_KEY is not set');
  const master = Buffer.from(raw, 'base64');
  const derive = (info: string) => Buffer.from(hkdfSync('sha256', master, Buffer.alloc(0), info, 32));
  return (k = { kek: derive('revidim/files/kek/v1'), name: derive('revidim/files/name/v1') });
}

export const storageConfigured = () => !!(process.env.S3_BUCKET && process.env.S3_ACCESS_KEY_ID && process.env.S3_SECRET_ACCESS_KEY);

let client: S3Client | null = null;
function s3() {
  return (client ??= new S3Client({
    region: process.env.S3_REGION || 'us-east-1',
    endpoint: process.env.S3_ENDPOINT || undefined,
    credentials: { accessKeyId: process.env.S3_ACCESS_KEY_ID!, secretAccessKey: process.env.S3_SECRET_ACCESS_KEY! },
  }));
}

/** Opaque object name for a document path. */
export function objectKey(relPath: string): string {
  const h = createHmac('sha256', keys().name).update(relPath).digest('hex');
  return `f/${h.slice(0, 2)}/${h}`;
}

export function encryptFile(plain: Buffer, key: string): Buffer {
  const dek = randomBytes(32);
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', dek, iv);
  c.setAAD(Buffer.from(key));
  const ct = Buffer.concat([c.update(plain), c.final()]);
  const tag = c.getAuthTag();
  const wiv = randomBytes(12);
  const w = createCipheriv('aes-256-gcm', keys().kek, wiv);
  w.setAAD(Buffer.from('dek:' + key));
  const wrapped = Buffer.concat([w.update(dek), w.final()]);
  const wtag = w.getAuthTag();
  dek.fill(0);
  return Buffer.concat([MAGIC, wiv, wrapped, wtag, iv, tag, ct]);
}

export function decryptFile(blob: Buffer, key: string): Buffer {
  if (!blob.subarray(0, 4).equals(MAGIC)) throw new Error('not an encrypted document');
  let o = 4;
  const take = (n: number) => blob.subarray(o, (o += n));
  const wiv = take(12), wrapped = take(32), wtag = take(16), iv = take(12), tag = take(16), ct = blob.subarray(o);
  const w = createDecipheriv('aes-256-gcm', keys().kek, wiv);
  w.setAAD(Buffer.from('dek:' + key));
  w.setAuthTag(wtag);
  const dek = Buffer.concat([w.update(wrapped), w.final()]);
  const d = createDecipheriv('aes-256-gcm', dek, iv);
  d.setAAD(Buffer.from(key));
  d.setAuthTag(tag);
  const out = Buffer.concat([d.update(ct), d.final()]);
  dek.fill(0);
  return out;
}

export async function putEncrypted(relPath: string, plain: Buffer): Promise<string> {
  const key = objectKey(relPath);
  await s3().send(new PutObjectCommand({ Bucket: process.env.S3_BUCKET, Key: key, Body: encryptFile(plain, key),
    ContentType: 'application/octet-stream' }));
  return key;
}

export async function exists(relPath: string): Promise<boolean> {
  try { await s3().send(new HeadObjectCommand({ Bucket: process.env.S3_BUCKET, Key: objectKey(relPath) })); return true; }
  catch { return false; }
}

/** Download and decrypt a document; null if it isn't in storage. */
export async function getDecrypted(relPath: string): Promise<Buffer | null> {
  const key = objectKey(relPath);
  try {
    const r = await s3().send(new GetObjectCommand({ Bucket: process.env.S3_BUCKET, Key: key }));
    const body = Buffer.from(await r.Body!.transformToByteArray());
    return decryptFile(body, key);
  } catch (e: any) {
    if (e?.name === 'NoSuchKey' || e?.$metadata?.httpStatusCode === 404) return null;
    throw e;
  }
}

// ---------- sync-app installers (not personal data: stored as-is under agent/, served by short-lived signed links) ----------
export async function putPlain(key: string, body: Buffer, contentType: string) {
  await s3().send(new PutObjectCommand({ Bucket: process.env.S3_BUCKET, Key: key, Body: body, ContentType: contentType }));
}
export async function getPlainJson<T>(key: string): Promise<T | null> {
  try {
    const r = await s3().send(new GetObjectCommand({ Bucket: process.env.S3_BUCKET, Key: key }));
    return JSON.parse(await r.Body!.transformToString()) as T;
  } catch { return null; }
}
export async function signedDownload(key: string, fileName: string, seconds = 300): Promise<string> {
  const { getSignedUrl } = await import('@aws-sdk/s3-request-presigner');
  return getSignedUrl(s3(), new GetObjectCommand({ Bucket: process.env.S3_BUCKET, Key: key,
    ResponseContentDisposition: `attachment; filename="${fileName}"` }), { expiresIn: seconds });
}
