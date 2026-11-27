'use strict';
const { tx, query } = require('../db/pool');
const { AppError } = require('../lib/errors');
const wallet = require('./walletService');
const settings = require('./settingsService');
const bus = require('../realtime/bus');
const { toMilli, accumulatorOddsMilli, payoutCents, formatCents } = require('../lib/betMath');
const { gradeSelection, settleBet } = require('../lib/settle');
const { selectionLabel } = require('../lib/labels');

async function loadBets(client, userId, ids) {
  const bets = await client.query(
    `SELECT id, type, stake_cents, total_odds, potential_return_cents, payout_cents, status, placed_at, settled_at
       FROM bets WHERE user_id = $1 AND id = ANY($2::bigint[]) ORDER BY id DESC`,
    [userId, ids]
  );
  return attachLegs(client, bets.rows);
}

async function attachLegs(client, bets) {
  if (!bets.length) return bets;
  const legs = await client.query(
    `SELECT id, bet_id, match_id, match_label, market_label, selection_label, odds, result
       FROM bet_legs WHERE bet_id = ANY($1::bigint[]) ORDER BY id`,
    [bets.map((b) => b.id)]
  );
  const by = new Map();
  for (const l of legs.rows) { if (!by.has(l.bet_id)) by.set(l.bet_id, []); by.get(l.bet_id).push(l); }
  return bets.map((b) => ({ ...b, legs: by.get(b.id) || [] }));
}

async function listBets(userId, { limit = 30, before = null, status = null } = {}) {
  const r = await query(
    `SELECT id, type, stake_cents, total_odds, potential_return_cents, payout_cents, status, placed_at, settled_at
       FROM bets WHERE user_id = $1 AND ($2::bigint IS NULL OR id < $2) AND ($4::text IS NULL OR status = $4) ORDER BY id DESC LIMIT $3`,
    [userId, before, limit, status]
  );
  return attachLegs({ query }, r.rows);
}

/**
 * Place a simulated bet. Everything below happens in ONE database transaction:
 * the wallet row is locked first, so a double-click or two browser tabs can never
 * spend the same credits twice, and odds are always re-read from the database
 * (the browser only tells us what it *saw*, never what to pay).
 */
async function placeBet(user, input) {
  const s = await settings.getAll();
  const { type, stakeCents, selectionIds, expectedOdds, idempotencyKey } = input;

  if (stakeCents < s.minStakeCents || stakeCents > s.maxStakeCents) {
    throw new AppError(400, 'INVALID_STAKE', `Stake must be between ${formatCents(s.minStakeCents)} and ${formatCents(s.maxStakeCents)}.`);
  }
  const ids = [...new Set(selectionIds)];
  if (ids.length !== selectionIds.length) throw new AppError(400, 'DUPLICATE_SELECTION', 'The same selection was added twice.');
  if (ids.length > s.maxLegs) throw new AppError(400, 'TOO_MANY_SELECTIONS', `A bet slip can hold at most ${s.maxLegs} selections.`);
  if (type === 'accumulator' && ids.length < 2) throw new AppError(400, 'ACCA_NEEDS_TWO', 'An accumulator needs at least two selections.');

  return tx(async (c) => {
    const w = await c.query(
      'SELECT w.balance_cents, u.status FROM wallets w JOIN users u ON u.id = w.user_id WHERE w.user_id = $1 FOR UPDATE OF w',
      [user.id]
    );
    if (!w.rowCount || w.rows[0].status !== 'active') throw new AppError(403, 'SUSPENDED', 'This account cannot place bets.');
    const balance = w.rows[0].balance_cents;

    // Replay protection: same idempotency key => return the bets that were already created.
    const prior = await c.query('SELECT id FROM bets WHERE user_id = $1 AND idempotency_key LIKE $2', [user.id, `${idempotencyKey}#%`]);
    if (prior.rowCount) {
      return { bets: await loadBets(c, user.id, prior.rows.map((r) => r.id)), balanceCents: balance, replayed: true };
    }

    const sel = await c.query(
      `SELECT s.id, s.market_key, s.outcome_key, s.line, s.odds, s.active,
              m.id AS match_id, m.home_name, m.away_name, m.status, m.enabled AS match_enabled, m.kickoff,
              l.enabled AS league_enabled, ms.enabled AS market_enabled, ms.label AS market_label
         FROM selections s
         JOIN matches m ON m.id = s.match_id
         JOIN leagues l ON l.id = m.league_id
         JOIN market_settings ms ON ms.market_key = s.market_key
        WHERE s.id = ANY($1::bigint[])
        FOR SHARE OF s`,
      [ids]
    );
    const byId = new Map(sel.rows.map((r) => [r.id, r]));
    const legs = [];
    const unavailable = [];
    const changed = [];
    for (const id of ids) {
      const r = byId.get(id);
      const startedScheduled = r && r.status === 'scheduled' && new Date(r.kickoff).getTime() <= Date.now();
      const bettable = r && r.active && r.match_enabled && r.league_enabled && r.market_enabled && ['scheduled', 'live'].includes(r.status) && !startedScheduled;
      if (!bettable) { unavailable.push({ selectionId: id }); continue; }
      const expected = expectedOdds[String(id)];
      if (expected === undefined) throw new AppError(400, 'VALIDATION', 'Missing the odds you were shown for a selection.');
      if (toMilli(expected) !== toMilli(r.odds)) changed.push({ selectionId: id, odds: r.odds, active: true });
      legs.push(r);
    }
    if (unavailable.length) throw new AppError(409, 'SELECTION_UNAVAILABLE', 'One or more selections are no longer available.', unavailable);
    if (changed.length) throw new AppError(409, 'ODDS_CHANGED', 'Odds changed. Check the new odds and place the bet again.', changed);

    if (type === 'accumulator' && new Set(legs.map((l) => l.match_id)).size !== legs.length) {
      throw new AppError(400, 'ACCA_SAME_MATCH', 'An accumulator can only include one selection per match.');
    }

    const plans = type === 'single'
      ? legs.map((l) => ({ legs: [l], oddsMilli: toMilli(l.odds) }))
      : [{ legs, oddsMilli: accumulatorOddsMilli(legs.map((l) => toMilli(l.odds))) }];
    for (const p of plans) {
      if (p.oddsMilli > s.maxTotalOddsMilli) throw new AppError(400, 'ODDS_TOO_HIGH', 'Total odds are above the allowed maximum.');
      if (payoutCents(stakeCents, p.oddsMilli) > s.maxPayoutCents) throw new AppError(400, 'PAYOUT_TOO_HIGH', 'Potential return is above the allowed maximum.');
    }
    if (balance < stakeCents * plans.length) throw new AppError(409, 'INSUFFICIENT_FUNDS', 'Not enough demo credits for this bet.');

    const betIds = [];
    let newBalance = balance;
    for (let i = 0; i < plans.length; i++) {
      const p = plans[i];
      const bet = await c.query(
        `INSERT INTO bets (user_id, type, stake_cents, total_odds, potential_return_cents, idempotency_key)
         VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
        [user.id, plans.length > 1 || type === 'single' ? 'single' : 'accumulator', stakeCents, p.oddsMilli / 1000, payoutCents(stakeCents, p.oddsMilli), `${idempotencyKey}#${i}`]
      );
      const betId = bet.rows[0].id;
      betIds.push(betId);
      for (const l of p.legs) {
        await c.query(
          `INSERT INTO bet_legs (bet_id, selection_id, match_id, market_key, outcome_key, line, odds, match_label, market_label, selection_label)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
          [betId, l.id, l.match_id, l.market_key, l.outcome_key, l.line, l.odds, `${l.home_name} v ${l.away_name}`, l.market_label, selectionLabel(l, l)]
        );
      }
      newBalance = await wallet.applyEntry(c, user.id, 'bet_stake', -stakeCents, { betId, memo: `Stake for bet #${betId} (simulation)` });
    }
    return { bets: await loadBets(c, user.id, betIds), balanceCents: newBalance, replayed: false };
  });
}

// ---------- Settlement (simulation) ----------

async function finalizeBet(c, betId) {
  const b = await c.query('SELECT id, user_id, stake_cents, status FROM bets WHERE id = $1 FOR UPDATE', [betId]);
  const bet = b.rows[0];
  if (!bet || bet.status !== 'pending') return;
  const legRows = await c.query('SELECT result, odds FROM bet_legs WHERE bet_id = $1', [betId]);
  const outcome = settleBet(legRows.rows.map((l) => ({ result: l.result, oddsMilli: toMilli(l.odds) })), bet.stake_cents);
  if (!outcome) return;
  await c.query('UPDATE bets SET status = $2, payout_cents = $3, settled_at = now() WHERE id = $1', [betId, outcome.status, outcome.payoutCents]);
  if (outcome.status === 'won') {
    await wallet.applyEntry(c, bet.user_id, 'bet_payout', outcome.payoutCents, { betId, memo: `Winnings for bet #${betId} (simulation)` });
  } else if (outcome.status === 'void') {
    await wallet.applyEntry(c, bet.user_id, 'bet_refund', bet.stake_cents, { betId, memo: `Stake returned for bet #${betId} (simulation)` });
  }
}

async function resolveMatch(matchId, grader, updateMatchSql, updateParams) {
  const result = await tx(async (c) => {
    const m = await c.query('SELECT id, settled FROM matches WHERE id = $1 FOR UPDATE', [matchId]);
    if (!m.rowCount) throw new AppError(404, 'NOT_FOUND', 'Match not found.');
    if (m.rows[0].settled) return { alreadySettled: true, bets: 0, match: null };
    await c.query(updateMatchSql, [matchId, ...updateParams]);
    const metaRow = await c.query('SELECT meta FROM matches WHERE id = $1', [matchId]);
    const meta = metaRow.rows[0].meta || {};
    const legs = await c.query("SELECT id, bet_id, market_key, outcome_key, line FROM bet_legs WHERE match_id = $1 AND result = 'pending' ORDER BY id", [matchId]);
    const betIds = [...new Set(legs.rows.map((l) => l.bet_id))].sort((a, b) => a - b);
    if (betIds.length) {
      // Lock order is always wallet first, then bet (same as placing a bet) to avoid deadlocks.
      const users = await c.query('SELECT DISTINCT user_id FROM bets WHERE id = ANY($1::bigint[]) ORDER BY user_id', [betIds]);
      await c.query('SELECT user_id FROM wallets WHERE user_id = ANY($1::bigint[]) ORDER BY user_id FOR UPDATE', [users.rows.map((u) => u.user_id)]);
    }
    // A leg whose data is not known yet (e.g. corners) stays pending and is settled on a later run.
    for (const l of legs.rows) {
      const result = grader(l, meta);
      if (result !== 'pending') await c.query('UPDATE bet_legs SET result = $2 WHERE id = $1', [l.id, result]);
    }
    for (const betId of betIds) await finalizeBet(c, betId);
    const left = await c.query("SELECT 1 FROM bet_legs WHERE match_id = $1 AND result = 'pending' LIMIT 1", [matchId]);
    if (!left.rowCount) await c.query('UPDATE matches SET settled = true, updated_at = now() WHERE id = $1', [matchId]);
    const fresh = await c.query('SELECT id, status, minute, home_score, away_score FROM matches WHERE id = $1', [matchId]);
    return { alreadySettled: false, bets: betIds.length, match: fresh.rows[0] };
  });
  if (result.match) {
    bus.emit('event', { type: 'match', matchId, status: result.match.status, minute: result.match.minute, home_score: result.match.home_score, away_score: result.match.away_score });
  }
  return result;
}

/** Finish a match with a final score and settle every pending bet leg on it. */
function settleMatch(matchId, homeScore, awayScore, extra = {}) {
  const patch = {};
  for (const k of ['htHome', 'htAway', 'corners', 'cards']) if (Number.isInteger(extra[k])) patch[k] = extra[k];
  return resolveMatch(
    matchId,
    (leg, meta) => gradeSelection(leg, homeScore, awayScore, meta),
    "UPDATE matches SET status = 'finished', minute = NULL, home_score = $2, away_score = $3, meta = meta || $4::jsonb, updated_at = now() WHERE id = $1",
    [homeScore, awayScore, JSON.stringify(patch)]
  );
}

/** Cancel a match: every pending leg becomes void and stakes are refunded. */
function cancelMatch(matchId) {
  return resolveMatch(matchId, () => 'void', "UPDATE matches SET status = 'cancelled', minute = NULL, updated_at = now() WHERE id = $1", []);
}

module.exports = { placeBet, listBets, settleMatch, cancelMatch };
