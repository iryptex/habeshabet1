'use strict';
const { tx, query } = require('../db/pool');
const { AppError } = require('../lib/errors');
const settings = require('./settingsService');

const TYPES = new Set(['demo_deposit', 'demo_withdrawal', 'bet_stake', 'bet_payout', 'bet_refund']);

/**
 * The ONLY function that changes a balance. It must be called inside a transaction.
 * 1) Locks the wallet row (so two requests can't change it at the same time),
 * 2) refuses to go below zero,
 * 3) writes the new balance AND a ledger row together.
 */
async function applyEntry(client, userId, type, deltaCents, { betId = null, memo }) {
  if (!TYPES.has(type)) throw new Error(`Unknown ledger type: ${type}`);
  if (!Number.isSafeInteger(deltaCents) || deltaCents === 0) throw new Error('Ledger amount must be a non-zero integer');
  const w = await client.query('SELECT balance_cents FROM wallets WHERE user_id = $1 FOR UPDATE', [userId]);
  if (!w.rowCount) throw new AppError(404, 'NO_WALLET', 'Wallet not found.');
  const next = w.rows[0].balance_cents + deltaCents;
  if (next < 0) throw new AppError(409, 'INSUFFICIENT_FUNDS', 'Not enough demo credits for this action.');
  await client.query('UPDATE wallets SET balance_cents = $2, updated_at = now() WHERE user_id = $1', [userId, next]);
  await client.query(
    'INSERT INTO ledger (user_id, type, amount_cents, balance_after_cents, bet_id, memo) VALUES ($1,$2,$3,$4,$5,$6)',
    [userId, type, deltaCents, next, betId, memo]
  );
  return next;
}

async function getWallet(userId, { limit = 50, before = null } = {}) {
  const bal = await query('SELECT balance_cents FROM wallets WHERE user_id = $1', [userId]);
  const rows = await query(
    `SELECT id, type, amount_cents, balance_after_cents, bet_id, memo, is_simulated, created_at
       FROM ledger WHERE user_id = $1 AND ($2::bigint IS NULL OR id < $2)
      ORDER BY id DESC LIMIT $3`,
    [userId, before, limit]
  );
  return { balanceCents: bal.rows[0] ? bal.rows[0].balance_cents : 0, entries: rows.rows };
}

async function deposit(userId, amountCents) {
  const s = await settings.getAll();
  if (amountCents > s.maxDemoDepositCents) throw new AppError(400, 'DEPOSIT_TOO_LARGE', 'That is above the demo deposit limit.');
  return tx((c) => applyEntry(c, userId, 'demo_deposit', amountCents, { memo: 'Simulated deposit (demo credits, no real money)' }));
}

async function withdraw(userId, amountCents) {
  return tx((c) => applyEntry(c, userId, 'demo_withdrawal', -amountCents, { memo: 'Simulated withdrawal (demo credits, no real money)' }));
}

module.exports = { applyEntry, getWallet, deposit, withdraw };
