// Builds the Windows installer on the Mac:  npm run agent:build
//   agent/build/app/    node.exe (Windows x64), agent.mjs (bundled agent), PGlite, schema.sql, install-task.ps1
//   agent/out/RevidimSync-Setup-<version>.exe  +  latest.json (version, sha256, size)
// Version: VERSION in agent/src/sync.ts. Publish with `npm run agent:publish`.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { build } from 'esbuild';

const NODE_VERSION = 'v22.24.0'; // Windows runtime shipped with the agent (LTS)
const root = new URL('..', import.meta.url).pathname;
const agentDir = join(root, 'agent');
const version = /VERSION = '([\d.]+)'/.exec(readFileSync(join(agentDir, 'src/sync.ts'), 'utf8'))![1];
const app = join(agentDir, 'build/app'), cache = join(agentDir, 'build/cache'), out = join(agentDir, 'out');
rmSync(app, { recursive: true, force: true });
for (const d of [app, cache, out]) mkdirSync(d, { recursive: true });
const sh = (cmd: string, args: string[], cwd = root) => execFileSync(cmd, args, { cwd, stdio: 'inherit' });

// 1. the agent, bundled into one file (PGlite stays a package: it loads its wasm/data files from disk)
await build({
  entryPoints: [join(agentDir, 'src/main.ts')], outfile: join(app, 'agent.mjs'), bundle: true, platform: 'node', target: 'node22',
  format: 'esm', external: ['@electric-sql/pglite', '@electric-sql/pglite/*', 'pg-native'], minify: false, legalComments: 'none',
  banner: { js: `import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);` },
});

// 2. PGlite (only what the agent loads: core + pg_trgm)
const pgl = join(root, 'node_modules/@electric-sql/pglite'), pglOut = join(app, 'node_modules/@electric-sql/pglite');
cpSync(pgl, pglOut, { recursive: true, filter: (p) => !p.endsWith('.map') && !(/\.tar\.gz$/.test(p) && !p.endsWith('pg_trgm.tar.gz')) });

// 3. Node.js runtime for Windows (cached; checked against nodejs.org's published SHA-256 list)
const zip = join(cache, `node-${NODE_VERSION}-win-x64.zip`);
if (!existsSync(zip)) {
  sh('curl', ['-fsSL', '-o', zip, `https://nodejs.org/dist/${NODE_VERSION}/node-${NODE_VERSION}-win-x64.zip`]);
  const sums = execFileSync('curl', ['-fsSL', `https://nodejs.org/dist/${NODE_VERSION}/SHASUMS256.txt`], { encoding: 'utf8' });
  const want = sums.split('\n').find((l) => l.endsWith(`node-${NODE_VERSION}-win-x64.zip`))?.split(/\s+/)[0];
  const got = createHash('sha256').update(readFileSync(zip)).digest('hex');
  if (!want || want !== got) { rmSync(zip); throw new Error('node.exe download checksum mismatch'); }
}
sh('unzip', ['-o', '-j', '-q', zip, `node-${NODE_VERSION}-win-x64/node.exe`, '-d', app]);

// 4. support files
cpSync(join(root, 'db/schema.sql'), join(app, 'schema.sql'));
cpSync(join(agentDir, 'install-task.ps1'), join(app, 'install-task.ps1'));
writeFileSync(join(app, 'package.json'), JSON.stringify({ name: 'revidim-sync', version, type: 'module', private: true }));

// 5. installer
const file = `RevidimSync-Setup-${version}.exe`;
sh('makensis', ['-V2', `-DVERSION=${version}`, `-DAPPDIR=${app}`, `-DOUTFILE=${join(out, file)}`, join(agentDir, 'installer.nsi')]);
const bytes = readFileSync(join(out, file));
const meta = { version, file, size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex'), built_at: new Date().toISOString(), node: NODE_VERSION };
writeFileSync(join(out, 'latest.json'), JSON.stringify(meta, null, 2));
const appSize = (dir: string): number => readdirSync(dir, { withFileTypes: true })
  .reduce((n, e) => n + (e.isDirectory() ? appSize(join(dir, e.name)) : statSync(join(dir, e.name)).size), 0);
console.log(`built ${file}: ${(bytes.length / 1e6).toFixed(1)} MB (app ${(appSize(app) / 1e6).toFixed(0)} MB unpacked), sha256 ${meta.sha256.slice(0, 16)}…`);
