import { getSyncStatus } from '../../../lib/sync';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
/** GET /api/sync-status — upload and linking progress (polled by the סנכרון page). */
export async function GET() {
  return Response.json(await getSyncStatus(), { headers: { 'cache-control': 'no-store' } });
}
