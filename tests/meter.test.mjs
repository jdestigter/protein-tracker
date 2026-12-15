// Offline tests for the anonymous activation counters. Run: node --test tests/*.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';

process.env.KV_REST_API_URL = 'https://redis.test';
process.env.KV_REST_API_TOKEN = 't';
process.env.METER_READ_KEY = 'rk';
const { default: handler, validCohort } = await import('../api/meter.js');

const iso = (t) => new Date(t).toISOString().slice(0, 10);
const d = new Date();
const sunday = iso(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - d.getUTCDay()));

async function call(method, body, headers = {}, reply = () => ({ result: 1 })) {
  const sent = [];
  globalThis.fetch = async (url, o) => {
    const cmds = JSON.parse(o.body);
    sent.push(...cmds);
    return { ok: true, json: async () => cmds.map(reply) };
  };
  const out = { sent };
  const res = { status(c) { out.status = c; return this; }, json(j) { out.json = j; return this; }, end() { return this; } };
  await handler({ method, body, headers }, res);
  return out;
}

test('POST adds one per counter, ignoring repeats', async () => {
  const r = await call('POST', { c: sunday, k: ['ob', 'fl', 'fl'] });
  assert.equal(r.status, 204);
  assert.deepEqual(r.sent, [['HINCRBY', `dailyp:${sunday}`, 'ob', 1], ['HINCRBY', `dailyp:${sunday}`, 'fl', 1]]);
});

test('bad input is rejected before it reaches the database', async () => {
  for (const b of [null, {}, { c: sunday }, { c: sunday, k: [] }, { c: sunday, k: ['evil'] }, { c: '2020-01-05', k: ['ob'] }, { c: 'x', k: ['ob'] }]) {
    const r = await call('POST', b);
    assert.equal(r.status, 400);
    assert.equal(r.sent.length, 0);
  }
});

test('cohort must be a recent Sunday', () => {
  const now = Date.parse('2026-12-15T18:00:00Z');
  assert.equal(validCohort('2026-12-13', now), true);
  assert.equal(validCohort('2026-12-14', now), false);
  assert.equal(validCohort('2026-12-20', now), false);
  assert.equal(validCohort('2026-10-18', now), false);
});

test('GET needs the read key and returns totals', async () => {
  assert.equal((await call('GET', null)).status, 401);
  const r = await call('GET', null, { authorization: 'Bearer rk' },
    (c) => ({ result: c[1] === `dailyp:${sunday}` ? ['ob', '10', 'w1d3', '4'] : [] }));
  assert.deepEqual(r.json, { cohorts: [{ cohort: sunday, ob: 10, w1d3: 4 }] });
});
