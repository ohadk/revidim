import { pool } from '../../../../lib/db';
import { agentState } from '../../../../lib/agent-apply';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** GET /api/agent/state — fingerprints the cloud holds (per customer + lookup tables), open agency cards, uploaded file count. */
export async function GET() {
  return Response.json(await agentState(pool));
}
