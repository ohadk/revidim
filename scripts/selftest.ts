import { config } from 'dotenv';
config({ path: '.env.local' });

const { q, pool } = await import('../src/lib/db.ts');
const { listCustomers, getCustomerFull } = await import('../src/lib/customers.ts');
const { tiffToPdf } = await import('../src/lib/documents.ts');

const act = await listCustomers({ status: 'active' }, { pageSize: 1, sort: 'policies' });
console.log('active total', act.total, JSON.stringify(act.rows[0].products));
console.log('inactive total', (await listCustomers({ status: 'inactive' }, { pageSize: 1 })).total);
{ // pick any customer's phone from the DB instead of hard-coding personal data
  const { q } = await import('../src/lib/db.ts');
  const [row] = await q(`SELECT phone_mobile FROM customers WHERE phone_mobile ~ '^05' LIMIT 1`);
  console.log('search by phone digits', row ? (await listCustomers({ q: row.phone_mobile })).rows.length : 'n/a', 'match(es)');
}
console.log('search by name', (await listCustomers({ q: 'זגורי' })).total);
const full = await getCustomerFull(act.rows[0].lak_num);
console.log('full keys', Object.fromEntries(Object.entries(full!).map(([k, v]) => [k, Array.isArray(v) ? v.length : typeof v])));
console.log('policy[0]', full!.policies[0].product_name, full!.policies[0].company_name, full!.policies[0].status, full!.policies[0].endorsements.length, 'endorsements');
const docs = await q(`SELECT id, file_path FROM documents WHERE file_path LIKE '%.tif' ORDER BY random() LIMIT 3`);
for (const d of docs) {
  const t = Date.now(); const pdf = await tiffToPdf(d.id, d.file_path);
  console.log('pdf', d.id, pdf.subarray(0, 5).toString(), (pdf.length / 1024).toFixed(0) + 'KB', Date.now() - t + 'ms');
  const t2 = Date.now(); await tiffToPdf(d.id, d.file_path); console.log('  cached', Date.now() - t2 + 'ms');
}
await pool.end();
