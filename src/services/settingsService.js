'use strict';
const { query, tx } = require('../db/pool');

const DEFAULTS = {
  siteName: 'HabeshaBet',
  welcomeCreditsCents: 100000,   // 1,000.00 demo credits for new accounts
  minStakeCents: 100,            // 1.00
  maxStakeCents: 1000000,        // 10,000.00
  maxPayoutCents: 100000000,     // 1,000,000.00
  maxTotalOddsMilli: 10000000,   // 10,000.000
  maxLegs: 15,
  maxDemoDepositCents: 500000,   // 5,000.00 per simulated deposit
};

let cache = null;
let cachedAt = 0;

async function getAll() {
  if (cache && Date.now() - cachedAt < 5000) return cache;
  const r = await query('SELECT key, value FROM site_settings');
  const s = { ...DEFAULTS };
  for (const row of r.rows) if (row.key in DEFAULTS) s[row.key] = row.value;
  cache = s;
  cachedAt = Date.now();
  return s;
}

async function update(patch) {
  await tx(async (c) => {
    for (const [key, value] of Object.entries(patch)) {
      if (!(key in DEFAULTS)) continue;
      await c.query(
        'INSERT INTO site_settings (key, value) VALUES ($1, $2::jsonb) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value',
        [key, JSON.stringify(value)]
      );
    }
  });
  cache = null;
  return getAll();
}

module.exports = { getAll, update, DEFAULTS };
