// Uploads the built installer (agent/out) to file storage so the agency can download it from the site (/sync → download):
//   npm run agent:build && npm run agent:publish
// Stored under agent/<file> + agent/latest.json; keeps older versions (agent/RevidimSync-Setup-<v>.exe).
import { config } from 'dotenv'; config({ path: '.env.local' });
import { readFileSync } from 'node:fs';
const { putPlain } = await import('../src/lib/filestore.ts');
const meta = JSON.parse(readFileSync('agent/out/latest.json', 'utf8'));
const bytes = readFileSync(`agent/out/${meta.file}`);
await putPlain(`agent/${meta.file}`, bytes, 'application/vnd.microsoft.portable-executable');
await putPlain('agent/latest.json', Buffer.from(JSON.stringify(meta, null, 2)), 'application/json');
console.log(`published ${meta.file} (${(bytes.length / 1e6).toFixed(1)} MB), version ${meta.version}`);
