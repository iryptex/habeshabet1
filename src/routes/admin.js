'use strict';
const express = require('express');
const { z } = require('zod');
const { query, tx } = require('../db/pool');
const { validate } = require('../middleware/validate');
const { requireAdmin } = require('../middleware/auth');
const { AppError } = require('../lib/errors');
const settings = require('../services/settingsService');
const betService = require('../services/betService');
const cache = require('../services/cacheService');
const sync = require('../services/syncService');

const router = express.Router();
router.use(requireAdmin); // EVERY admin API route is protected here, on the server.

const id = z.object({ id: z.coerce.number().int().positive() });
const page = z.object({ limit: z.coerce.number().int().min(1).max(200).default(100), before: z.coerce.number().int().positive().optional() });

async function audit(adminId, action, target, details) {
  await query('INSERT INTO admin_audit (admin_id, action, target, details) VALUES ($1,$2,$3,$4)', [adminId, action, target, details ? JSON.stringify(details) : null]);
}

router.get('/stats', async (req, res, next) => {
  try {
    const config = require('../config');
    const usageRow = config.providerName === 'api-football' ? await query("SELECT value FROM site_settings WHERE key = 'apiUsage'") : { rows: [] };
    const today = new Date().toISOString().slice(0, 10);
    const usage = usageRow.rows[0] && usageRow.rows[0].value && usageRow.rows[0].value.day === today ? usageRow.rows[0].value.used : 0;
    const [u, b, l, m, mismatch, sample, err] = await Promise.all([
      query("SELECT count(*)::int AS total, count(*) FILTER (WHERE status='suspended')::int AS suspended, count(*) FILTER (WHERE role='admin')::int AS admins FROM users"),
      query(`SELECT count(*)::int AS total, count(*) FILTER (WHERE status='pending')::int AS pending, count(*) FILTER (WHERE status='won')::int AS won,
                    count(*) FILTER (WHERE status='lost')::int AS lost, COALESCE(sum(stake_cents),0) AS staked, COALESCE(sum(payout_cents),0) AS paid_out FROM bets`),
      query("SELECT COALESCE(sum(balance_cents),0) AS total_balance FROM wallets"),
      query("SELECT count(*) FILTER (WHERE status='live')::int AS live, count(*) FILTER (WHERE status='scheduled')::int AS scheduled, count(*) FILTER (WHERE status='finished')::int AS finished FROM matches"),
      query(`SELECT count(*)::int AS n FROM (SELECT w.user_id FROM wallets w LEFT JOIN ledger l ON l.user_id = w.user_id
              GROUP BY w.user_id, w.balance_cents HAVING w.balance_cents <> COALESCE(sum(l.amount_cents),0)) x`),
      query("SELECT count(*)::int AS n FROM matches WHERE source='sample' AND enabled AND status IN ('live','scheduled')"),
      query("SELECT count(*)::int AS n FROM error_log WHERE created_at > now() - interval '24 hours'"),
    ]);
    const bets = b.rows[0];
    res.json({
      users: u.rows[0], bets, matches: m.rows[0],
      demoCreditsInWallets: l.rows[0].total_balance,
      houseResultCents: bets.staked - bets.paid_out,
      ledgerMismatches: mismatch.rows[0].n,           // must always be 0
      sampleMatchesVisible: sample.rows[0].n,
      errorsLast24h: err.rows[0].n,
      api: config.providerName === 'api-football' ? { used: usage, budget: config.apiFootball.dailyBudget } : null,
      sync: sync.state,
    });
  } catch (e) { next(e); }
});

// ---- users ----
router.get('/users', async (req, res, next) => {
  try {
    const r = await query(`SELECT u.id, u.customer_code, u.phone, u.username, u.role, u.status, u.created_at, u.last_login_at, w.balance_cents,
                                  (SELECT count(*)::int FROM bets b WHERE b.user_id = u.id) AS bets
                             FROM users u LEFT JOIN wallets w ON w.user_id = u.id ORDER BY u.id DESC LIMIT 500`);
    res.json({ users: r.rows });
  } catch (e) { next(e); }
});
router.patch('/users/:id', validate(id, 'params'), validate(z.object({ role: z.enum(['user', 'admin']).optional(), status: z.enum(['active', 'suspended']).optional() }).refine((v) => v.role || v.status, 'Nothing to change.')), async (req, res, next) => {
  try {
    const target = Number(req.params.id);
    if (target === req.user.id) throw new AppError(400, 'SELF_CHANGE', 'You cannot change your own role or status.');
    const { role, status } = req.valid;
    const r = await query('UPDATE users SET role = COALESCE($2, role), status = COALESCE($3, status) WHERE id = $1 RETURNING id, role, status', [target, role || null, status || null]);
    if (!r.rowCount) throw new AppError(404, 'NOT_FOUND', 'User not found.');
    if (status === 'suspended') await query('DELETE FROM sessions WHERE user_id = $1', [target]);
    await audit(req.user.id, 'user.update', `user:${target}`, { role, status });
    res.json({ user: r.rows[0] });
  } catch (e) { next(e); }
});

// ---- money & bets (read-only) ----
router.get('/transactions', validate(page, 'query'), async (req, res, next) => {
  try {
    const r = await query(`SELECT l.id, l.created_at, u.username, l.type, l.amount_cents, l.balance_after_cents, l.bet_id, l.memo
                             FROM ledger l JOIN users u ON u.id = l.user_id WHERE ($2::bigint IS NULL OR l.id < $2) ORDER BY l.id DESC LIMIT $1`, [req.valid.limit, req.valid.before || null]);
    res.json({ transactions: r.rows });
  } catch (e) { next(e); }
});
router.get('/bets', validate(page.extend({ status: z.enum(['pending', 'won', 'lost', 'void']).optional() }), 'query'), async (req, res, next) => {
  try {
    const r = await query(`SELECT b.id, b.placed_at, u.username, b.type, b.stake_cents, b.total_odds, b.potential_return_cents, b.payout_cents, b.status,
                                  (SELECT string_agg(bl.match_label || ': ' || bl.selection_label || ' @' || bl.odds, ' | ' ORDER BY bl.id) FROM bet_legs bl WHERE bl.bet_id = b.id) AS legs
                             FROM bets b JOIN users u ON u.id = b.user_id
                            WHERE ($2::bigint IS NULL OR b.id < $2) AND ($3::text IS NULL OR b.status = $3) ORDER BY b.id DESC LIMIT $1`,
      [req.valid.limit, req.valid.before || null, req.valid.status || null]);
    res.json({ bets: r.rows });
  } catch (e) { next(e); }
});

// ---- matches / leagues / markets ----
router.get('/matches', validate(z.object({ q: z.string().trim().max(40).optional(), status: z.enum(['live', 'scheduled', 'finished', 'cancelled']).optional() }), 'query'), async (req, res, next) => {
  try {
    const q = req.valid.q ? '%' + req.valid.q.replace(/[\\%_]/g, (m) => '\\' + m) + '%' : null;
    const r = await query(`SELECT m.id, m.source, m.home_name, m.away_name, m.kickoff, m.status, m.minute, m.home_score, m.away_score, m.enabled, m.featured, m.settled, l.name AS league
                             FROM matches m JOIN leagues l ON l.id = m.league_id
                            WHERE ($1::text IS NULL OR m.home_name ILIKE $1 OR m.away_name ILIKE $1 OR l.name ILIKE $1) AND ($2::text IS NULL OR m.status = $2)
                            ORDER BY m.kickoff DESC LIMIT 150`, [q, req.valid.status || null]);
    res.json({ matches: r.rows });
  } catch (e) { next(e); }
});
router.patch('/matches/:id', validate(id, 'params'), validate(z.object({ enabled: z.boolean().optional(), featured: z.boolean().optional() })), async (req, res, next) => {
  try {
    const r = await query('UPDATE matches SET enabled = COALESCE($2, enabled), featured = COALESCE($3, featured) WHERE id = $1 RETURNING id', [Number(req.params.id), req.valid.enabled ?? null, req.valid.featured ?? null]);
    if (!r.rowCount) throw new AppError(404, 'NOT_FOUND', 'Match not found.');
    cache.del('matches:'); cache.del('leagues');
    await audit(req.user.id, 'match.update', `match:${req.params.id}`, req.valid);
    res.json({ ok: true });
  } catch (e) { next(e); }
});
router.post('/matches/:id/settle', validate(id, 'params'), validate(z.object({ homeScore: z.number().int().min(0).max(50), awayScore: z.number().int().min(0).max(50), htHome: z.number().int().min(0).max(50).optional(), htAway: z.number().int().min(0).max(50).optional(), corners: z.number().int().min(0).max(60).optional(), cards: z.number().int().min(0).max(30).optional() })), async (req, res, next) => {
  try {
    const out = await betService.settleMatch(Number(req.params.id), req.valid.homeScore, req.valid.awayScore, req.valid);
    cache.del('matches:');
    await audit(req.user.id, 'match.settle', `match:${req.params.id}`, { ...req.valid, betsSettled: out.bets, alreadySettled: out.alreadySettled });
    res.json(out);
  } catch (e) { next(e); }
});
router.post('/matches/:id/cancel', validate(id, 'params'), async (req, res, next) => {
  try {
    const out = await betService.cancelMatch(Number(req.params.id));
    cache.del('matches:');
    await audit(req.user.id, 'match.cancel', `match:${req.params.id}`, { betsRefunded: out.bets });
    res.json(out);
  } catch (e) { next(e); }
});

router.get('/leagues', async (req, res, next) => {
  try {
    const r = await query('SELECT l.id, l.name, l.country, l.source, l.enabled, l.sort_order, (SELECT count(*)::int FROM matches m WHERE m.league_id = l.id) AS matches FROM leagues l ORDER BY l.sort_order, l.country, l.name');
    res.json({ leagues: r.rows });
  } catch (e) { next(e); }
});
router.patch('/leagues/:id', validate(id, 'params'), validate(z.object({ enabled: z.boolean().optional(), sort_order: z.number().int().min(0).max(10000).optional() })), async (req, res, next) => {
  try {
    const r = await query('UPDATE leagues SET enabled = COALESCE($2, enabled), sort_order = COALESCE($3, sort_order) WHERE id = $1 RETURNING id', [Number(req.params.id), req.valid.enabled ?? null, req.valid.sort_order ?? null]);
    if (!r.rowCount) throw new AppError(404, 'NOT_FOUND', 'League not found.');
    cache.del('matches:'); cache.del('leagues');
    await audit(req.user.id, 'league.update', `league:${req.params.id}`, req.valid);
    res.json({ ok: true });
  } catch (e) { next(e); }
});

router.get('/markets', async (req, res, next) => {
  try { res.json({ markets: (await query('SELECT market_key, label, enabled, sort_order FROM market_settings ORDER BY sort_order')).rows }); } catch (e) { next(e); }
});
router.patch('/markets/:key', validate(z.object({ key: z.string().max(30) }), 'params'), validate(z.object({ enabled: z.boolean() })), async (req, res, next) => {
  try {
    const r = await query('UPDATE market_settings SET enabled = $2 WHERE market_key = $1 RETURNING market_key', [req.params.key, req.valid.enabled]);
    if (!r.rowCount) throw new AppError(404, 'NOT_FOUND', 'Market not found.');
    cache.del('matches:');
    await audit(req.user.id, 'market.update', `market:${req.params.key}`, req.valid);
    res.json({ ok: true });
  } catch (e) { next(e); }
});

// ---- settings, errors, audit ----
const settingsSchema = z.object({
  siteName: z.string().trim().min(1).max(40),
  welcomeCreditsCents: z.number().int().min(0).max(100000000),
  minStakeCents: z.number().int().min(1).max(100000000),
  maxStakeCents: z.number().int().min(1).max(100000000),
  maxPayoutCents: z.number().int().min(100).max(1e12),
  maxTotalOddsMilli: z.number().int().min(1010).max(1e9),
  maxLegs: z.number().int().min(2).max(30),
  maxDemoDepositCents: z.number().int().min(100).max(1e9),
}).partial().refine((v) => v.minStakeCents === undefined || v.maxStakeCents === undefined || v.minStakeCents <= v.maxStakeCents, 'Minimum stake cannot exceed maximum stake.');

router.get('/settings', async (req, res, next) => { try { res.json({ settings: await settings.getAll() }); } catch (e) { next(e); } });
router.put('/settings', validate(settingsSchema), async (req, res, next) => {
  try {
    const next_ = await settings.update(req.valid);
    await audit(req.user.id, 'settings.update', 'settings', req.valid);
    res.json({ settings: next_ });
  } catch (e) { next(e); }
});
router.get('/errors', async (req, res, next) => {
  try { res.json({ errors: (await query('SELECT id, created_at, source, message, path, user_id FROM error_log ORDER BY id DESC LIMIT 200')).rows }); } catch (e) { next(e); }
});
router.get('/audit', async (req, res, next) => {
  try { res.json({ audit: (await query('SELECT a.id, a.created_at, u.username AS admin, a.action, a.target, a.details FROM admin_audit a JOIN users u ON u.id = a.admin_id ORDER BY a.id DESC LIMIT 200')).rows }); } catch (e) { next(e); }
});

router.post('/sync', async (req, res, next) => {
  try {
    const config = require('../config');
    const { getRealProvider } = require('../providers');
    const provider = getRealProvider();
    if (!provider) {
      throw new AppError(400, 'SAMPLE_MODE', 'Manual provider sync is only available when SPORTS_PROVIDER=api-football.');
    }
    await sync.syncFixtures(provider);
    await sync.syncPrematchOdds(provider);
    if (config.sync.liveSeconds > 0) await sync.syncLive(provider);
    await audit(req.user.id, 'sync.run', 'provider:' + provider.name, { state: sync.state });
    res.json({ ok: true, sync: sync.state });
  } catch (e) { next(e); }
});

module.exports = router;
