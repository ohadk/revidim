// Agent configuration and secrets.
//
// <data dir>/config.json  { cloudUrl, agentName, revidimRoot, intervalMin, secrets: "dpapi:<b64>" | "plain:<b64>" }
//   data dir: %ProgramData%\RevidimSync on Windows (REVIDIM_SYNC_DATA overrides), ~/.revidim-sync elsewhere.
//   secrets (sync token, data key, storage keys) are protected with Windows DPAPI for the account the agent runs as
//   (the service runs as SYSTEM), so the file is useless if copied to another machine.
//
// Connection file (made on the Mac with `npm run agent:code`): password-protected (scrypt + AES-256-GCM) bundle of the
// cloud URL and the secrets. The password travels separately (phone), the file on a USB stick / e-mail.
import { createDecipheriv, scryptSync } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync, renameSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

export type Secrets = {
  AGENT_TOKEN: string; DATA_KEY: string;
  S3_ENDPOINT: string; S3_REGION: string; S3_BUCKET: string; S3_ACCESS_KEY_ID: string; S3_SECRET_ACCESS_KEY: string;
};
export type Config = { cloudUrl: string; agentName: string; revidimRoot: string; intervalMin: number; secrets: string };

const win = process.platform === 'win32';
export const dataDir = process.env.REVIDIM_SYNC_DATA
  ?? (win ? join(process.env.ProgramData ?? 'C:\\ProgramData', 'RevidimSync') : join(homedir(), '.revidim-sync'));
mkdirSync(dataDir, { recursive: true });
const configPath = join(dataDir, 'config.json');

export function loadConfig(): Config | null {
  if (!existsSync(configPath)) return null;
  return JSON.parse(readFileSync(configPath, 'utf8')) as Config;
}
export function saveConfig(c: Config) {
  writeFileSync(configPath + '.tmp', JSON.stringify(c, null, 2));
  renameSync(configPath + '.tmp', configPath);
}

// ---------- DPAPI (Windows) ----------
function powershell(script: string, input: string): string {
  const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script],
    { input, encoding: 'utf8', windowsHide: true, maxBuffer: 1 << 20 });
  if (r.status !== 0) throw new Error('DPAPI failed: ' + (r.stderr || r.error?.message || r.status));
  return r.stdout.trim();
}
const PS_PREFIX = `Add-Type -AssemblyName System.Security; $in = [Console]::In.ReadToEnd().Trim();`;

export function protectSecrets(s: Secrets): string {
  const b64 = Buffer.from(JSON.stringify(s), 'utf8').toString('base64');
  if (!win) return 'plain:' + b64; // development on the Mac only
  return 'dpapi:' + powershell(`${PS_PREFIX} [Convert]::ToBase64String([Security.Cryptography.ProtectedData]::Protect(
    [Convert]::FromBase64String($in), $null, [Security.Cryptography.DataProtectionScope]::CurrentUser))`, b64);
}
export function unprotectSecrets(v: string): Secrets {
  const [kind, data] = [v.slice(0, v.indexOf(':')), v.slice(v.indexOf(':') + 1)];
  let b64 = data;
  if (kind === 'dpapi') b64 = powershell(`${PS_PREFIX} [Convert]::ToBase64String([Security.Cryptography.ProtectedData]::Unprotect(
    [Convert]::FromBase64String($in), $null, [Security.Cryptography.DataProtectionScope]::CurrentUser))`, data);
  else if (kind !== 'plain') throw new Error('unknown secrets format');
  return JSON.parse(Buffer.from(b64, 'base64').toString('utf8')) as Secrets;
}

// ---------- connection file ----------
export type Connection = { cloudUrl: string; agentName: string; secrets: Secrets };
export function openConnection(fileText: string, password: string): Connection {
  const f = JSON.parse(fileText.trim()) as { v: number; kind: string; salt: string; iv: string; tag: string; ct: string };
  if (f.kind !== 'revidim-sync-connection' || f.v !== 1) throw new Error('זה לא קובץ חיבור של רבידים');
  const key = scryptSync(password, Buffer.from(f.salt, 'base64'), 32, { N: 1 << 15, r: 8, p: 1, maxmem: 64 << 20 });
  const d = createDecipheriv('aes-256-gcm', key, Buffer.from(f.iv, 'base64'));
  d.setAuthTag(Buffer.from(f.tag, 'base64'));
  try {
    return JSON.parse(Buffer.concat([d.update(Buffer.from(f.ct, 'base64')), d.final()]).toString('utf8')) as Connection;
  } catch {
    throw new Error('סיסמה שגויה');
  }
}

/** Load secrets into the environment the shared modules read (crypto, file storage). */
export function applySecrets(s: Secrets) {
  for (const [k, v] of Object.entries(s)) process.env[k] = v;
}
