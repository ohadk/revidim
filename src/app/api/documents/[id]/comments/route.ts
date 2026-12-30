import { q } from '../../../../../lib/db';
import { docRef, encrypt, encryptedDb } from '../../../../../lib/crypto';

type Doc = { id: number; lak_num: number | null; rt_num: number | null; file_key: string | null; doc_date: string | null; doc_ref: string | null };
async function docOf(id: string) {
  const [d] = await q<Doc>(`SELECT id, lak_num, rt_num, file_key, doc_date, doc_ref FROM documents WHERE id = $1`, [Number(id)]);
  return d ? { ...d, ref: d.doc_ref ?? docRef(d) } : null; // local DB: Revidim documents get their doc_ref on the fly
}

/** GET /api/documents/:id/comments — comments made in the web app on this document. */
export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const d = await docOf((await params).id);
  if (!d) return Response.json({ error: 'not found' }, { status: 404 });
  return Response.json(await q(`SELECT id, text, created_by, created_at FROM document_comments WHERE doc_ref = $1 ORDER BY created_at`, [d.ref]));
}

/** POST {text} adds a comment; POST {delete: <comment id>} removes one (its author only). */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const d = await docOf((await params).id);
  if (!d) return Response.json({ error: 'not found' }, { status: 404 });
  const who = req.headers.get('x-user') ?? 'api';
  const b = await req.json().catch(() => null);
  if (b?.delete) {
    await q(`DELETE FROM document_comments WHERE id = $1 AND doc_ref = $2 AND created_by = $3`, [Number(b.delete), d.ref, who]);
    return Response.json({ ok: true });
  }
  const text = typeof b?.text === 'string' ? b.text.trim().slice(0, 2000) : '';
  if (!text) return Response.json({ error: 'text required' }, { status: 400 });
  const [c] = await q(`INSERT INTO document_comments (doc_ref, lak_num, text, created_by) VALUES ($1, $2, $3, $4) RETURNING id, created_at`,
    [d.ref, d.lak_num, encryptedDb() ? encrypt(text) : text, who]);
  return Response.json({ ok: true, id: c.id, created_at: c.created_at, created_by: who, text });
}
