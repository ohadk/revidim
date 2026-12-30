import { pool } from '../../../../lib/db';
import { storedPage } from '../../../../lib/agent-apply';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** GET /api/agent/stored?after=<doc_ref> — files already in storage, 20k per page: [[doc_ref, size], ...] */
export async function GET(req: Request) {
  const after = new URL(req.url).searchParams.get('after') ?? '';
  return Response.json(await storedPage(pool, after));
}
