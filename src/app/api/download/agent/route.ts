import { getPlainJson, signedDownload, storageConfigured } from '../../../../lib/filestore';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
type Latest = { version: string; file: string; size: number; sha256: string; built_at: string };

/** GET /api/download/agent → the latest Windows installer (signed link, 5 minutes). Signed-in users only (middleware). */
export async function GET() {
  if (!storageConfigured()) return Response.json({ error: 'storage not configured' }, { status: 503 });
  const latest = await getPlainJson<Latest>('agent/latest.json');
  if (!latest) return Response.json({ error: 'no installer published yet' }, { status: 404 });
  return Response.redirect(await signedDownload(`agent/${latest.file}`, latest.file), 302);
}
