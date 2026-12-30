// Makes the connection file for the agency PC's sync agent:  npm run agent:code
//   asks for a password (typed twice, not shown), writes agent/out/revidim-sync-connection.revidim
//   The file holds the cloud URL, the agent's token, the data key and the storage keys — encrypted with the password
//   (scrypt + AES-256-GCM). Send the file and the password by different routes (e.g. file by e-mail, password by phone).
// Also creates AGENT_TOKEN in .env.local if missing (add the same value to Vercel: see README).
import { config } from 'dotenv';
import { createCipheriv, randomBytes, scryptSync } from 'node:crypto';
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
config({ path: '.env.local' });

if (!process.env.AGENT_TOKEN) {
  const t = randomBytes(32).toString('base64url');
  appendFileSync('.env.local', `\n# sync agent (agency PC) → /api/agent/*\nAGENT_TOKEN=${t}\n`);
  process.env.AGENT_TOKEN = t;
  console.log('AGENT_TOKEN created in .env.local');
}
const need = ['DATA_KEY', 'S3_ENDPOINT', 'S3_REGION', 'S3_BUCKET', 'S3_ACCESS_KEY_ID', 'S3_SECRET_ACCESS_KEY'];
for (const k of need) if (!process.env[k]) throw new Error(`${k} missing in .env.local`);
const cloudUrl = process.argv.find((a) => a.startsWith('--url='))?.slice(6) ?? process.env.AGENT_CLOUD_URL ?? 'https://revidim.vercel.app';

async function ask(q: string): Promise<string> {
  if (process.env.AGENT_CODE_PASSWORD) return process.env.AGENT_CODE_PASSWORD; // tests only
  const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
  (rl as any)._writeToOutput = (s: string) => { if (s.includes(q)) process.stdout.write(s); };
  return new Promise((res) => rl.question(q, (a) => { rl.close(); process.stdout.write('\n'); res(a); }));
}
const pw = await ask('Password for the connection file (min 10 chars): ');
if (pw.length < 10) throw new Error('password too short');
if ((await ask('Again: ')) !== pw) throw new Error('passwords differ');

const payload = {
  cloudUrl, agentName: 'agency-pc',
  secrets: Object.fromEntries(['AGENT_TOKEN', ...need].map((k) => [k, process.env[k]])),
};
const salt = randomBytes(16), iv = randomBytes(12);
const key = scryptSync(pw, salt, 32, { N: 1 << 15, r: 8, p: 1, maxmem: 64 << 20 });
const c = createCipheriv('aes-256-gcm', key, iv);
const ct = Buffer.concat([c.update(JSON.stringify(payload), 'utf8'), c.final()]);
mkdirSync('agent/out', { recursive: true });
const out = process.argv.find((a) => a.startsWith('--out='))?.slice(6) ?? 'agent/out/revidim-sync-connection.revidim';
writeFileSync(out, JSON.stringify({ v: 1, kind: 'revidim-sync-connection', salt: salt.toString('base64'), iv: iv.toString('base64'),
  tag: c.getAuthTag().toString('base64'), ct: ct.toString('base64') }), { mode: 0o600 });
console.log(`connection file for ${cloudUrl}: ${out}`);
