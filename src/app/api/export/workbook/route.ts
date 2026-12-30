import { toWorkbook, filtersFromSearch } from '../../../../lib/export';

/** GET /api/export/workbook?<customer filters> — Excel with Customers / Policies / Life policies / Claims / Documents sheets */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const buf = await toWorkbook(filtersFromSearch(url.searchParams), url.origin);
  return new Response(new Uint8Array(buf), { headers: {
    'content-type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'content-disposition': `attachment; filename="revidim-${new Date().toISOString().slice(0, 10)}.xlsx"` } });
}
