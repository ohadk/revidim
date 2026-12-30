import { assignScan, deleteScan, reopenScan } from '../../../../lib/scans';

/** POST /api/scans/:id {action: 'assign', lak_num, description?, policy_key?} | {action: 'delete', note?} | {action: 'reopen'} */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const id = Number((await params).id);
  const b = await req.json().catch(() => null);
  const who = req.headers.get('x-user') ?? 'api';
  try {
    if (b?.action === 'assign') {
      const docId = await assignScan(id, Number(b.lak_num), who, typeof b.description === 'string' ? b.description : null,
        typeof b.policy_key === 'string' && b.policy_key ? b.policy_key : null);
      return Response.json({ ok: true, document_id: docId });
    }
    if (b?.action === 'delete') { await deleteScan(id, who, typeof b.note === 'string' ? b.note.slice(0, 300) : null); return Response.json({ ok: true }); }
    if (b?.action === 'reopen') { await reopenScan(id); return Response.json({ ok: true }); }
    return Response.json({ error: 'action: assign | delete | reopen' }, { status: 400 });
  } catch (e: any) {
    return Response.json({ error: String(e?.message ?? e) }, { status: 409 });
  }
}
