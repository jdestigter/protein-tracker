// Anonymous activation counters. Stores weekly totals only: no IDs, no IPs,
// no food text, no per-user rows. POST adds to a total; GET reads them back.
const FIELDS = new Set(['ob', 'fl', 'fl0']);
for (let w = 1; w <= 4; w++) for (let d = 1; d <= 7; d++) FIELDS.add(`w${w}d${d}`);
const DAY = 86400000;

const URL_ = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
const TOKEN = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;

async function redis(commands) {
  const r = await fetch(`${URL_}/pipeline`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${TOKEN}` },
    body: JSON.stringify(commands),
    signal: AbortSignal.timeout(5000),
  });
  if (!r.ok) throw new Error(`redis ${r.status}`);
  const out = await r.json();
  if (out.some((x) => x.error)) throw new Error('redis command failed');
  return out.map((x) => x.result);
}

// Cohort = the Sunday that starts the install week; only recent ones accepted.
export function validCohort(c, now = Date.now()) {
  if (typeof c !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(c)) return false;
  const t = Date.parse(`${c}T00:00:00Z`);
  if (Number.isNaN(t) || new Date(t).toISOString().slice(0, 10) !== c) return false;
  return new Date(t).getUTCDay() === 0 && t <= now + DAY && t >= now - 49 * DAY;
}

export default async function handler(req, res) {
  if (!URL_ || !TOKEN) return res.status(503).json({ error: 'Not configured' });
  try {
    if (req.method === 'POST') {
      const { c, k } = req.body || {};
      if (!validCohort(c) || !Array.isArray(k) || !k.length || k.length > FIELDS.size || !k.every((f) => FIELDS.has(f))) {
        return res.status(400).json({ error: 'Invalid input' });
      }
      await redis([...new Set(k)].map((f) => ['HINCRBY', `dailyp:${c}`, f, 1]));
      return res.status(204).end();
    }
    if (req.method === 'GET') {
      const key = process.env.METER_READ_KEY;
      if (!key || req.headers.authorization !== `Bearer ${key}`) return res.status(401).json({ error: 'Unauthorized' });
      const d = new Date();
      const sunday = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - d.getUTCDay());
      const weeks = Array.from({ length: 12 }, (_, i) => new Date(sunday - i * 7 * DAY).toISOString().slice(0, 10));
      const rows = await redis(weeks.map((w) => ['HGETALL', `dailyp:${w}`]));
      const cohorts = weeks.map((cohort, i) => {
        const o = {};
        for (let j = 0; j < (rows[i] || []).length; j += 2) o[rows[i][j]] = Number(rows[i][j + 1]);
        return { cohort, ...o };
      }).filter((o) => o.ob);
      return res.status(200).json({ cohorts });
    }
    return res.status(405).json({ error: 'Method not allowed' });
  } catch (e) {
    console.error('meter:', e?.message);
    return res.status(502).json({ error: 'Unavailable' });
  }
}
