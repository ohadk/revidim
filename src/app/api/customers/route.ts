import { listCustomers } from '../../../lib/customers';
import { filtersFromSearch } from '../../../lib/export';

/** GET /api/customers?q=&status=active|inactive|expired,...&company=&activeSince=YYYY-MM-DD&page=1&pageSize=50&sort=activity|name|lak|policies */
export async function GET(req: Request) {
  const sp = new URL(req.url).searchParams;
  const res = await listCustomers(filtersFromSearch(sp), {
    page: Number(sp.get('page') ?? 1), pageSize: Number(sp.get('pageSize') ?? 50), sort: sp.get('sort') ?? undefined,
  });
  return Response.json(res);
}
