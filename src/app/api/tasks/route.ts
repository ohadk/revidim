import { listTasks } from '../../../lib/tasks';

/** GET /api/tasks?status=open|closed&customer=<lak> — cards for the agency (also for integrations). */
export async function GET(req: Request) {
  const u = new URL(req.url).searchParams;
  return Response.json(await listTasks(u.get('status') === 'closed' ? 'closed' : 'open', Number(u.get('customer')) || undefined));
}
