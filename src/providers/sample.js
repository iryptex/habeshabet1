'use strict';
/**
 * SAMPLE DATA. Fictional clubs, simulated odds, simulated live play.
 * It exists so the whole site can be developed and tested without an API key.
 * Everything created here has source = 'sample' and the website labels it clearly.
 *
 * Odds come from a simple Poisson goals model with a ~5-6% bookmaker margin, so the
 * markets are consistent with each other (they are NOT real bookmaker prices).
 */
const { query, tx } = require('../db/pool');
const { applyOdds } = require('../services/oddsService');
const bus = require('../realtime/bus');
const betService = require('../services/betService');
const { logError } = require('../services/errorLog');

function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const LEAGUES = [
  ['England', 'Premier Division'], ['England', 'Second Division'],
  ['Spain', 'Premier Division'], ['Spain', 'Second Division'],
  ['Italy', 'Premier Division'], ['Italy', 'Second Division'],
  ['Germany', 'Premier Division'], ['Germany', 'Second Division'],
  ['France', 'Premier Division'], ['Netherlands', 'Premier Division'], ['Portugal', 'Premier Division'],
  ['Ethiopia', 'Premier Division'], ['Kenya', 'Premier Division'], ['Egypt', 'Premier Division'],
  ['Brazil', 'Premier Division'], ['Argentina', 'Premier Division'],
];
const PLACES = ['Ashford', 'Brenton', 'Calder', 'Dunmore', 'Eastvale', 'Fairhaven', 'Glenrock', 'Harlow', 'Ironbridge', 'Kingsmere',
  'Lakeside', 'Marlow', 'Northgate', 'Oakhurst', 'Pinecrest', 'Queensbury', 'Redcliffe', 'Stonebridge', 'Thornbury', 'Westfield',
  'Aldermoor', 'Brightwater', 'Cresthill', 'Dawnport', 'Elmstead', 'Foxhollow'];
const SUFFIX = ['United', 'Town', 'Athletic', 'Rovers', 'City', 'Wanderers', 'FC'];

function poisson(lambda, max = 9) {
  const out = [Math.exp(-lambda)];
  for (let k = 1; k <= max; k++) out.push((out[k - 1] * lambda) / k);
  return out;
}

/** Result/total/both-score probabilities for a score that starts at h0-a0 with Poisson goals still to come. */
function goalMatrix(lH, lA, h0, a0) {
  const ph = poisson(lH);
  const pa = poisson(lA);
  let p1 = 0, pX = 0, p2 = 0, btts = 0, sum = 0;
  const totals = new Array(30).fill(0);
  for (let i = 0; i < ph.length; i++) {
    for (let j = 0; j < pa.length; j++) {
      const p = ph[i] * pa[j];
      const h = h0 + i, a = a0 + j;
      if (h > a) p1 += p; else if (h < a) p2 += p; else pX += p;
      if (h > 0 && a > 0) btts += p;
      totals[h + a] += p;
      sum += p;
    }
  }
  return { p1: p1 / sum, pX: pX / sum, p2: p2 / sum, btts: btts / sum, totals: totals.map((t) => t / sum) };
}

/** P(current + X > line) where X ~ Poisson(remaining) */
function probOver(remaining, current, line) {
  const need = Math.floor(line - current);
  if (need < 0) return 1;
  const pmf = poisson(Math.max(remaining, 1e-9), 60);
  let under = 0;
  for (let k = 0; k <= need && k < pmf.length; k++) under += pmf[k];
  return 1 - under;
}

/**
 * Odds for every market. par = { lh, la, lc, lk } expected goals / corners / cards for 90 minutes;
 * st = { hs, as, minute, corners, cards } current state (minute 0 = before kick-off).
 */
function computeRows(par, st = {}, noise = () => 0.5) {
  const { lh, la, lc = 10, lk = 4 } = par;
  const { hs = 0, as = 0, minute = 0, corners = 0, cards = 0 } = st;
  const left = Math.max(0, 90 - minute) / 90;
  const htLeft = minute < 45 ? (45 - minute) / 45 : 0;
  const full = goalMatrix(lh * left, la * left, hs, as);
  const jitter = () => 1 + (noise() - 0.5) * 0.02;
  const mk = (p, margin) => Math.min(250, Math.max(1.01, Math.round((100 / (Math.max(p, 1e-6) * margin)) * jitter()) / 100));
  const rows = [];
  const row = (market_key, outcome_key, p, margin, line = 0, off = false) => {
    const odds = mk(p, margin);
    rows.push({ market_key, outcome_key, line, odds, active: !off && odds >= 1.03 && odds <= 100 });
  };
  const lines = (key, remaining, current, list, off = false) => {
    for (const line of list) {
      const over = probOver(remaining, current, line);
      row(key, 'over', over, 1.05, line, off);
      row(key, 'under', 1 - over, 1.05, line, off);
    }
  };

  row('1x2', '1', full.p1, 1.06); row('1x2', 'X', full.pX, 1.06); row('1x2', '2', full.p2, 1.06);
  row('double_chance', '1X', full.p1 + full.pX, 1.05); row('double_chance', '12', full.p1 + full.p2, 1.05); row('double_chance', 'X2', full.pX + full.p2, 1.05);
  row('btts', 'yes', full.btts, 1.05); row('btts', 'no', 1 - full.btts, 1.05);
  if (full.p1 + full.p2 > 0.001) {
    row('dnb', '1', full.p1 / (full.p1 + full.p2), 1.05); row('dnb', '2', full.p2 / (full.p1 + full.p2), 1.05);
  }
  for (const line of [0.5, 1.5, 2.5, 3.5, 4.5]) {
    let under = 0;
    for (let t = 0; t <= Math.floor(line); t++) under += full.totals[t];
    row('over_under', 'over', 1 - under, 1.05, line); row('over_under', 'under', under, 1.05, line);
  }
  let odd = 0;
  full.totals.forEach((p, t) => { if (t % 2 === 1) odd += p; });
  row('odd_even', 'odd', odd, 1.05); row('odd_even', 'even', 1 - odd, 1.05);

  // First-half markets close at half-time.
  const htOff = htLeft === 0;
  const half = goalMatrix(lh * 0.45 * htLeft, la * 0.45 * htLeft, htOff ? 0 : hs, htOff ? 0 : as);
  row('ht_1x2', '1', half.p1, 1.07, 0, htOff); row('ht_1x2', 'X', half.pX, 1.07, 0, htOff); row('ht_1x2', '2', half.p2, 1.07, 0, htOff);
  for (const line of [0.5, 1.5]) {
    let under = 0;
    for (let t = 0; t <= Math.floor(line); t++) under += half.totals[t];
    row('ht_over_under', 'over', 1 - under, 1.05, line, htOff); row('ht_over_under', 'under', under, 1.05, line, htOff);
  }
  lines('corners_ou', lc * left, corners, [8.5, 9.5, 10.5, 11.5]);
  lines('cards_ou', lk * left, cards, [2.5, 3.5, 4.5, 5.5]);
  return rows;
}

async function ensureLeagues() {
  const ids = [];
  for (let i = 0; i < LEAGUES.length; i++) {
    const [country, name] = LEAGUES[i];
    const r = await query(
      `INSERT INTO leagues (source, provider_ref, name, country, sort_order) VALUES ('sample', $1, $2, $3, $4)
       ON CONFLICT (source, provider_ref) DO UPDATE SET provider_ref = EXCLUDED.provider_ref RETURNING id`,
      [`sample-league-${i}`, `${name} (sample)`, country, 10 + i]
    );
    ids.push(r.rows[0].id);
  }
  return ids;
}

const params = (meta) => ({ lh: meta.lh, la: meta.la, lc: meta.lc || 10, lk: meta.lk || 4 });

async function createMatch(leagueId, leagueIdx, kickoff, live, r) {
  const places = [...PLACES].sort(() => r() - 0.5).slice(0, 2);
  const names = places.map((pl) => `${pl} ${SUFFIX[Math.floor(r() * SUFFIX.length)]}`);
  const sh = 0.6 + r() * 0.9, sa = 0.6 + r() * 0.9;
  const lh = Math.round(1.45 * Math.sqrt(sh / sa) * 100) / 100;
  const la = Math.round(1.15 * Math.sqrt(sa / sh) * 100) / 100;
  const lc = Math.round((8.5 + (lh + la) * 0.8 + (r() - 0.5) * 2) * 10) / 10;
  const lk = Math.round((3.2 + r() * 2.2) * 10) / 10;
  const meta = { lh, la, lc, lk };
  let minute = null, hs = null, as = null, status = 'scheduled';
  if (live) {
    status = 'live';
    minute = 1 + Math.floor(r() * 80);
    hs = 0; as = 0; meta.corners = 0; meta.cards = 0;
    for (let m = 1; m <= minute; m++) {
      if (r() < lh / 90) hs++;
      if (r() < la / 90) as++;
      if (r() < lc / 90) meta.corners++;
      if (r() < lk / 90) meta.cards++;
      if (m === 45) { meta.htHome = hs; meta.htAway = as; }
    }
  }
  const ref = `sample-${leagueIdx}-${kickoff.getTime()}-${Math.floor(r() * 1e6)}`;
  const m = await query(
    `INSERT INTO matches (source, provider_ref, league_id, home_name, away_name, kickoff, status, minute, home_score, away_score, featured, meta)
     VALUES ('sample',$1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) ON CONFLICT DO NOTHING RETURNING id`,
    [ref, leagueId, names[0], names[1], kickoff, status, minute, hs, as, leagueIdx < 4 && r() < 0.18, JSON.stringify(meta)]
  );
  if (!m.rowCount) return;
  await applyOdds(m.rows[0].id, computeRows(meta, { hs: hs || 0, as: as || 0, minute: live ? minute : 0, corners: meta.corners || 0, cards: meta.cards || 0 }, r));
}

/** Older sample matches (made before the new markets existed) get the new markets too. */
async function upgradeSample() {
  const old = await query("SELECT id, meta FROM matches WHERE source = 'sample' AND status = 'scheduled' AND NOT (meta ? 'lc')");
  for (const m of old.rows) {
    const meta = { ...m.meta, lc: Math.round((8.5 + (m.meta.lh + m.meta.la) * 0.8) * 10) / 10, lk: 4.2 };
    await query('UPDATE matches SET meta = $2::jsonb WHERE id = $1', [m.id, JSON.stringify(meta)]);
    await applyOdds(m.id, computeRows(meta, {}, Math.random));
  }
}

/** Make sure plenty of sample fixtures exist (called at start-up and every few minutes). */
async function ensureSampleData() {
  await upgradeSample();
  const have = await query("SELECT count(*)::int AS n FROM matches WHERE source = 'sample' AND status = 'scheduled'");
  const first = (await query("SELECT count(*)::int AS n FROM matches WHERE source = 'sample'")).rows[0].n === 0;
  if (have.rows[0].n >= 180) return;
  const leagueIds = await ensureLeagues();
  const r = rng(Date.now() & 0xffffffff);
  const now = Date.now();
  for (let i = 0; i < leagueIds.length; i++) {
    if (first) {
      const liveCount = 1 + (r() < 0.45 ? 1 : 0);
      for (let k = 0; k < liveCount; k++) await createMatch(leagueIds[i], i, new Date(now - 60000 * (10 + Math.floor(r() * 70))), true, r);
    }
    const missing = Math.max(0, 12 - Math.round(have.rows[0].n / leagueIds.length));
    for (let k = 0; k < missing; k++) {
      await createMatch(leagueIds[i], i, new Date(now + 60000 * (20 + Math.floor(r() * 60 * 24 * 6))), false, r);
    }
  }
  console.log('[sample] sample fixtures ready (fictional teams, simulated odds).');
}

let ticking = false;
/** One simulated "minute" for every live sample match, plus kick-offs and full-time. */
async function tick() {
  if (ticking) return;
  ticking = true;
  try {
    const r = Math.random;
    const due = await query("SELECT id, meta FROM matches WHERE source = 'sample' AND status = 'scheduled' AND kickoff <= now()");
    for (const m of due.rows) {
      await query("UPDATE matches SET status = 'live', minute = 1, home_score = 0, away_score = 0, meta = meta || '{\"corners\":0,\"cards\":0}'::jsonb, updated_at = now() WHERE id = $1", [m.id]);
      bus.emit('event', { type: 'match', matchId: m.id, status: 'live', minute: 1, home_score: 0, away_score: 0 });
      await applyOdds(m.id, computeRows(params(m.meta), { minute: 1 }, r));
    }
    const live = await query("SELECT id, minute, home_score, away_score, meta FROM matches WHERE source = 'sample' AND status = 'live'");
    for (const m of live.rows) {
      const par = params(m.meta);
      const minute = (m.minute || 0) + 1;
      let hs = m.home_score || 0, as = m.away_score || 0;
      let corners = m.meta.corners || 0, cards = m.meta.cards || 0;
      if (minute >= 90) {
        // Full time: finish the match and settle demo bets (older matches without a stored half-time score get a plausible one).
        await betService.settleMatch(m.id, hs, as, { htHome: m.meta.htHome ?? Math.floor(hs / 2), htAway: m.meta.htAway ?? Math.floor(as / 2), corners, cards });
        continue;
      }
      if (r() < par.lh / 90) hs++;
      if (r() < par.la / 90) as++;
      if (r() < par.lc / 90) corners++;
      if (r() < par.lk / 90) cards++;
      const patch = { corners, cards };
      if (minute === 45) { patch.htHome = hs; patch.htAway = as; }
      await query('UPDATE matches SET minute = $2, home_score = $3, away_score = $4, meta = meta || $5::jsonb, updated_at = now() WHERE id = $1', [m.id, minute, hs, as, JSON.stringify(patch)]);
      bus.emit('event', { type: 'match', matchId: m.id, status: 'live', minute, home_score: hs, away_score: as });
      await applyOdds(m.id, computeRows(par, { hs, as, minute, corners, cards }, r));
    }
  } catch (err) {
    await logError('sample-ticker', err);
  } finally {
    ticking = false;
  }
}

function start() {
  // Switching back to sample mode: show sample matches again and hide real-provider matches.
  query("UPDATE matches SET enabled = (source = 'sample')").catch((e) => logError('sample-seed', e));
  ensureSampleData().catch((e) => logError('sample-seed', e));
  const t1 = setInterval(tick, 6000);
  const t2 = setInterval(() => ensureSampleData().catch((e) => logError('sample-seed', e)), 10 * 60000);
  return () => { clearInterval(t1); clearInterval(t2); };
}

module.exports = { start, ensureSampleData, computeRows, tick };
