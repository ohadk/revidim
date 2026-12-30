import { q } from '../../../../lib/db';
import { buildWhere, getCustomerFull } from '../../../../lib/customers';
import { filtersFromSearch } from '../../../../lib/export';

/** GET /api/export/dump?<customer filters> — NDJSON stream: one full nested customer document per line */
export async function GET(req: Request) {
  const { sql, params } = buildWhere(filtersFromSearch(new URL(req.url).searchParams));
  const ids = await q<{ lak_num: number }>(`SELECT c.lak_num FROM customers c ${sql} ORDER BY c.lak_num`, params);
  const enc = new TextEncoder();
  let i = 0;
  const stream = new ReadableStream({
    async pull(ctrl) {
      if (i >= ids.length) return ctrl.close();
      const doc = await getCustomerFull(ids[i++].lak_num);
      ctrl.enqueue(enc.encode(JSON.stringify(doc) + '\n'));
    },
  });
  return new Response(stream, { headers: { 'content-type': 'application/x-ndjson; charset=utf-8',
    'content-disposition': `attachment; filename="revidim-dump-${new Date().toISOString().slice(0, 10)}.ndjson"` } });
}
