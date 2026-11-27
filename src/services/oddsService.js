'use strict';
const { tx } = require('../db/pool');
const bus = require('../realtime/bus');

const round2 = (n) => Math.round(Number(n) * 100) / 100;
const keyOf = (r) => `${r.market_key}|${r.outcome_key}|${Number(r.line || 0)}`;

/**
 * Make a match's selections equal to `rows`.
 * rows: [{ market_key, outcome_key, line, odds, active? }]
 * - changed odds are updated, new selections inserted,
 * - selections the provider no longer supplies are switched off (never shown, never bettable),
 * - only real changes are written, and a WebSocket event is sent for them.
 */
async function applyOdds(matchId, rows) {
  const changes = await tx(async (c) => {
    const existing = await c.query('SELECT id, market_key, outcome_key, line, odds, active FROM selections WHERE match_id = $1', [matchId]);
    const byKey = new Map(existing.rows.map((r) => [keyOf(r), r]));
    const seen = new Set();
    const out = [];
    for (const row of rows) {
      let odds = round2(row.odds);
      let active = row.active !== false;
      if (!Number.isFinite(odds) || odds <= 1) { odds = 1.01; active = false; }
      const k = keyOf(row);
      seen.add(k);
      const old = byKey.get(k);
      if (!old) {
        const ins = await c.query(
          `INSERT INTO selections (match_id, market_key, outcome_key, line, odds, active) VALUES ($1,$2,$3,$4,$5,$6)
           ON CONFLICT (match_id, market_key, outcome_key, line) DO NOTHING RETURNING id`,
          [matchId, row.market_key, row.outcome_key, Number(row.line || 0), odds, active]
        );
        if (ins.rowCount) out.push({ id: ins.rows[0].id, odds, active });
      } else if (old.odds !== odds || old.active !== active) {
        await c.query('UPDATE selections SET odds = $2, active = $3, updated_at = now() WHERE id = $1', [old.id, odds, active]);
        out.push({ id: old.id, odds, active });
      }
    }
    for (const old of existing.rows) {
      if (!seen.has(keyOf(old)) && old.active) {
        await c.query('UPDATE selections SET active = false, updated_at = now() WHERE id = $1', [old.id]);
        out.push({ id: old.id, odds: old.odds, active: false });
      }
    }
    return out;
  });
  if (changes.length) bus.emit('event', { type: 'odds', matchId, changes });
  return changes.length;
}

module.exports = { applyOdds, round2 };
