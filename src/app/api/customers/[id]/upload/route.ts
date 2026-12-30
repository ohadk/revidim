import { randomUUID } from 'node:crypto';
import { q } from '../../../../../lib/db';
import { encrypt, encryptedDb } from '../../../../../lib/crypto';
import { putEncrypted, storageConfigured } from '../../../../../lib/filestore';
import { createTask } from '../../../../../lib/tasks';

export const runtime = 'nodejs';
const MAX = 4 * 1024 * 1024; // the hosting accepts 4.5 MB per request

/** POST /api/customers/:id/upload (multipart: file, description, policy_key?) — a document added in the web app.
 *  Stored encrypted in file storage; a card tells the agency to scan/attach it in Revidim too. */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const lak = Number((await params).id);
  if (!storageConfigured()) return Response.json({ error: 'file storage not configured' }, { status: 503 });
  const form = await req.formData().catch(() => null);
  const file = form?.get('file');
  if (!(file instanceof File) || !file.size) return Response.json({ error: 'file required' }, { status: 400 });
  if (file.size > MAX) return Response.json({ error: 'הקובץ גדול מ-4MB' }, { status: 413 });
  const [c] = await q<{ lak_num: number }>(`SELECT lak_num FROM customers WHERE lak_num = $1`, [lak]);
  if (!c) return Response.json({ error: 'unknown customer' }, { status: 404 });
  const who = req.headers.get('x-user') ?? 'api';
  const description = String(form!.get('description') ?? '').trim().slice(0, 300) || file.name;
  const policyKey = String(form!.get('policy_key') ?? '') || null;
  const name = file.name.replace(/[\\/:*?"<>|]+/g, '_').slice(-120);
  const path = `cloud/${lak}/${randomUUID()}-${name}`;
  await putEncrypted(path, Buffer.from(await file.arrayBuffer()));
  const e = (v: string | null) => (v && encryptedDb() ? encrypt(v) : v);
  const today = new Date().toISOString().slice(0, 10);
  const [d] = await q<{ id: number }>(`INSERT INTO documents (lak_num, file_key, description, doc_date, file_path, file_size, policy_key, link_source, in_storage, origin, doc_ref)
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, true, 'cloud', $9) RETURNING id`,
    [lak, e(name), e(description), today, e(path), file.size, policyKey, policyKey ? 'cloud' : null, 'c:' + randomUUID()]);
  await createTask({ lak_num: lak, kind: 'document', created_by: who, document_id: d.id, policy_key: policyKey,
    payload: { file_name: name, description, size: file.size, date: today } });
  return Response.json({ ok: true, id: d.id });
}
