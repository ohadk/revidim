import { q } from '../../../lib/db';

/** GET /api/meta — lookups and counts (companies, statuses, last import) */
export async function GET() {
  const [statuses, companies, lastImport] = await Promise.all([
    q(`SELECT status, status_reason, count(*)::int AS customers FROM customers GROUP BY 1,2 ORDER BY 3 DESC`),
    q(`SELECT co.code, co.name, count(p.*)::int AS policies, count(p.*) FILTER (WHERE p.status='active')::int AS active_policies
       FROM companies co LEFT JOIN policies p ON p.company_code = co.code GROUP BY co.code, co.name ORDER BY 4 DESC, 3 DESC`),
    q(`SELECT started_at, finished_at, stats FROM import_runs WHERE finished_at IS NOT NULL ORDER BY id DESC LIMIT 1`),
  ]);
  return Response.json({ statuses, companies, last_import: lastImport[0] ?? null });
}
