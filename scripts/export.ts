// Full offline export → exports/<date>/
//   customers.ndjson     one full nested customer document per line (customer + policies/endorsements + life + claims + notes + documents + comms)
//   customers.json       same, as one JSON array
//   csv/<table>.csv      flat tables (UTF-8 with BOM for Excel)
//   revidim.xlsx         workbook with Customers / Policies / Life policies / Claims / Notes / Documents / Emails & faxes sheets
// Usage: npm run export [-- --status=active] [-- --activeSince=2020-01-01]
import { config } from 'dotenv';
import { mkdirSync, writeFileSync, createWriteStream } from 'node:fs';
import { join } from 'node:path';

config({ path: '.env.local' });
const { q, pool } = await import('../src/lib/db.ts');
const { buildWhere, getCustomerFull } = await import('../src/lib/customers.ts');
const { TABLES, toCsv, toWorkbook } = await import('../src/lib/export.ts');

const args = Object.fromEntries(process.argv.slice(2).filter((a) => a.startsWith('--')).map((a) => a.slice(2).split('=')));
const filters = { status: args.status, company: args.company, activeSince: args.activeSince, q: args.q, includeDeleted: args.includeDeleted !== '0' };
const baseUrl = args.baseUrl ?? 'http://localhost:3100';

const dir = join('exports', new Date().toISOString().slice(0, 10));
mkdirSync(join(dir, 'csv'), { recursive: true });
console.log('Exporting to', dir, 'filters:', filters);

for (const [name, fn] of Object.entries(TABLES)) {
  const rows = await fn(filters, baseUrl);
  writeFileSync(join(dir, 'csv', `${name}.csv`), toCsv(rows));
  console.log(`  csv/${name}.csv  ${rows.length} rows`);
}

writeFileSync(join(dir, 'revidim.xlsx'), await toWorkbook(filters, baseUrl));
console.log('  revidim.xlsx');

const { sql, params } = buildWhere(filters);
const ids = await q<{ lak_num: number }>(`SELECT c.lak_num FROM customers c ${sql} ORDER BY c.lak_num`, params);
const nd = createWriteStream(join(dir, 'customers.ndjson'));
const arr = createWriteStream(join(dir, 'customers.json'));
arr.write('[\n');
for (let i = 0; i < ids.length; i++) {
  const doc = await getCustomerFull(ids[i].lak_num);
  const line = JSON.stringify(doc);
  nd.write(line + '\n');
  arr.write((i ? ',\n' : '') + line);
  if ((i + 1) % 1000 === 0) console.log(`  customers ${i + 1}/${ids.length}`);
}
arr.write('\n]\n');
await Promise.all([new Promise((r) => nd.end(r)), new Promise((r) => arr.end(r))]);
console.log(`  customers.ndjson / customers.json  ${ids.length} customers`);
await pool.end();
