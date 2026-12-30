import { pool } from '../../../../lib/db';
import { applyBundles, applyOrphans, applyLookups, type OrphansPush, recordStored, removeCustomers, type LookupPush, type PushBundle } from '../../../../lib/agent-apply';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

type Push = {
  agent?: string; version?: string; info?: unknown;
  bundles?: PushBundle[]; removed?: number[]; orphans?: OrphansPush; lookups?: LookupPush;
  stored?: { doc_ref: string; file_size: number | null }[];
  /** one part of a large JSON payload ({orphans}); applied when the last part arrives */
  stage?: { id: string; index: number; total: number; data: string };
};

const ENC_PREFIX = /^enc:[vj]1:/;

/**
 * POST /api/agent/push — one batch from the agency PC (the agent keeps each body under 4 MB).
 * Bundles arrive with personal fields already encrypted; a bundle whose customer name isn't ciphertext is refused,
 * so a misconfigured agent can never store plain personal data.
 */
export async function POST(req: Request) {
  let body = (await req.json()) as Push;
  if (body.stage) {
    const { id, index, total, data } = body.stage;
    await pool.query(`DELETE FROM agent_staging WHERE created_at < now() - interval '1 day'`);
    await pool.query(`INSERT INTO agent_staging (id, idx, total, data) VALUES ($1,$2,$3,$4) ON CONFLICT (id, idx) DO UPDATE SET data = EXCLUDED.data`,
      [id, index, total, data]);
    const { rows } = await pool.query(`SELECT count(*)::int n, string_agg(data, '' ORDER BY idx) d FROM agent_staging WHERE id = $1`, [id]);
    if (rows[0].n < total) return Response.json({ staged: index + 1, of: total });
    await pool.query(`DELETE FROM agent_staging WHERE id = $1`, [id]);
    const whole = JSON.parse(rows[0].d) as Push;
    body = { agent: body.agent, version: body.version, info: body.info, orphans: whole.orphans };
  }
  const bundles = body.bundles ?? [];
  for (const b of bundles) {
    const name = (b.customer as Record<string, unknown>)?.full_name;
    if (typeof b.lak_num !== 'number' || typeof b.hash !== 'string' || (name != null && !ENC_PREFIX.test(String(name))))
      return Response.json({ error: `bundle ${b.lak_num} is not encrypted / malformed` }, { status: 400 });
  }
  const client = await pool.connect();
  try {
    if (body.lookups) await applyLookups(client, body.lookups);
    const applied = await applyBundles(client, bundles);
    await removeCustomers(client, body.removed ?? []);
    if (body.orphans) await applyOrphans(client, body.orphans);
    await recordStored(client, body.stored ?? []);
    if (body.agent) {
      await client.query(`INSERT INTO agent_heartbeat (agent, version, last_seen, last_push, info) VALUES ($1, $2, now(), CASE WHEN $4 THEN now() END, $3)
        ON CONFLICT (agent) DO UPDATE SET version = EXCLUDED.version, last_seen = now(), info = EXCLUDED.info,
          last_push = CASE WHEN $4 THEN now() ELSE agent_heartbeat.last_push END`,
        [body.agent, body.version ?? null, JSON.stringify(body.info ?? null), applied > 0 || (body.removed?.length ?? 0) > 0]);
    }
    return Response.json({ applied, removed: body.removed?.length ?? 0, stored: body.stored?.length ?? 0 });
  } catch (e) {
    return Response.json({ error: 'apply failed', detail: String(e).slice(0, 300) }, { status: 500 });
  } finally {
    client.release();
  }
}
