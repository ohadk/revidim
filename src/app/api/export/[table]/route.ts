import { TABLES, toCsv, filtersFromSearch, type TableName } from '../../../../lib/export';

/** GET /api/export/:table?format=csv|json&<customer filters>   table = customers | policies | life_policies | claims | documents | notes | communications */
export async function GET(req: Request, { params }: { params: Promise<{ table: string }> }) {
  const { table } = await params;
  const fn = TABLES[table as TableName];
  if (!fn) return Response.json({ error: `unknown table; use one of ${Object.keys(TABLES).join(', ')}` }, { status: 400 });
  const url = new URL(req.url);
  const rows = await fn(filtersFromSearch(url.searchParams), url.origin);
  const stamp = new Date().toISOString().slice(0, 10);
  if (url.searchParams.get('format') === 'json') return Response.json(rows);
  return new Response(toCsv(rows), { headers: { 'content-type': 'text/csv; charset=utf-8',
    'content-disposition': `attachment; filename="revidim-${table}-${stamp}.csv"` } });
}
