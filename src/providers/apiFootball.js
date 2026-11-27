'use strict';
/**
 * Adapter for API-Football (v3). It turns the provider's JSON into HabeshaBet's own
 * format, so the rest of the app never depends on the provider.
 *
 * IMPORTANT: written from the provider's public documentation and NOT yet tested against a
 * live key. After you add a key, check the first sync in the admin "Errors" tab and compare a
 * few odds with the provider's dashboard. Only the five supported markets are imported.
 */
const config = require('../config');
const { AppError } = require('../lib/errors');

const cfg = config.apiFootball;
const name = 'api-football';

// ---- request budget (protects your plan's daily quota) ----
let day = new Date().toISOString().slice(0, 10);
let used = 0;
let remainingHeader = null;
let usageLoaded = false;

// The request count is saved in the database, so restarting the server never "forgets" what was already spent today.
async function loadUsage() {
  usageLoaded = true;
  try {
    const { query } = require('../db/pool');
    const r = await query("SELECT value FROM site_settings WHERE key = 'apiUsage'");
    const v = r.rows[0] && r.rows[0].value;
    if (v && v.day === day) used = Math.max(used, Number(v.used) || 0);
  } catch (_) { /* counting in memory only */ }
}
function saveUsage() {
  try {
    const { query } = require('../db/pool');
    query("INSERT INTO site_settings (key, value) VALUES ('apiUsage', $1::jsonb) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value", [JSON.stringify({ day, used })]).catch(() => {});
  } catch (_) { /* ignore */ }
}

async function call(path, params = {}) {
  const today = new Date().toISOString().slice(0, 10);
  if (today !== day) { day = today; used = 0; remainingHeader = null; usageLoaded = false; }
  if (!usageLoaded) await loadUsage();
  if (used >= cfg.dailyBudget) throw new AppError(429, 'BUDGET', `Daily API budget of ${cfg.dailyBudget} requests used up.`);
  if (remainingHeader !== null && remainingHeader <= 2) throw new AppError(429, 'BUDGET', 'Provider says the daily quota is almost exhausted.');
  const url = new URL(path, cfg.baseUrl);
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== '') url.searchParams.set(k, v);
  used++;
  saveUsage();
  const res = await fetch(url, { headers: { 'x-apisports-key': cfg.key, Accept: 'application/json' }, signal: AbortSignal.timeout(15000) });
  const rem = Number(res.headers.get('x-ratelimit-requests-remaining'));
  if (Number.isFinite(rem)) remainingHeader = rem;
  if (!res.ok) throw new Error(`API-Football HTTP ${res.status} for ${path}`);
  const json = await res.json();
  const errs = json && json.errors;
  if (errs && (Array.isArray(errs) ? errs.length : Object.keys(errs).length)) {
    throw new Error(`API-Football error: ${JSON.stringify(errs).slice(0, 300)}`);
  }
  if (!json || !Array.isArray(json.response)) throw new Error('API-Football returned an unexpected response shape');
  return json;
}

const usage = () => ({ used, budget: cfg.dailyBudget, providerRemaining: remainingHeader });

// ---- fixtures ----
const LIVE = new Set(['1H', 'HT', '2H', 'ET', 'BT', 'P', 'LIVE', 'INT']);
const DONE = new Set(['FT', 'AET', 'PEN']);
const CANCELLED = new Set(['PST', 'CANC', 'ABD', 'AWD', 'WO']);

function mapStatus(short) {
  if (LIVE.has(short)) return 'live';
  if (DONE.has(short)) return 'finished';
  if (CANCELLED.has(short)) return 'cancelled';
  return 'scheduled'; // NS, TBD, SUSP and anything unknown stay scheduled
}

function normalizeFixture(item) {
  try {
    const status = mapStatus(item.fixture.status && item.fixture.status.short);
    return {
      ref: String(item.fixture.id),
      kickoff: new Date(item.fixture.date),
      status,
      minute: status === 'live' ? (item.fixture.status.elapsed ?? null) : null,
      htHome: item.score && item.score.halftime && Number.isInteger(item.score.halftime.home) ? item.score.halftime.home : null,
      htAway: item.score && item.score.halftime && Number.isInteger(item.score.halftime.away) ? item.score.halftime.away : null,
      homeScore: Number.isInteger(item.goals.home) ? item.goals.home : null,
      awayScore: Number.isInteger(item.goals.away) ? item.goals.away : null,
      league: { ref: String(item.league.id), name: String(item.league.name), country: String(item.league.country || 'World'), logo: item.league.logo || null, season: item.league.season != null ? String(item.league.season) : null },
      home: { name: String(item.teams.home.name), logo: item.teams.home.logo || null },
      away: { name: String(item.teams.away.name), logo: item.teams.away.logo || null },
    };
  } catch (_) {
    return null; // skip malformed rows instead of failing the whole sync
  }
}

async function fetchFixtures(date) {
  const j = await call('/fixtures', { date });
  return j.response.map(normalizeFixture).filter(Boolean);
}
async function fetchLiveFixtures() {
  const j = await call('/fixtures', { live: 'all' });
  return j.response.map(normalizeFixture).filter(Boolean);
}

// ---- odds ----
const num = (v) => { const n = Number(v); return Number.isFinite(n) && n > 1 && n < 1000 ? n : null; };

const LINE_RANGE = { over_under: 6.5, ht_over_under: 3.5, corners_ou: 25.5, cards_ou: 12.5 };
const BAD_WORDS = /home|away|1st|first|2nd|second|asian|race|1x2|handicap|odd|even|player|booking points|yellow|red card/;

/** Which over/under family does this provider market name belong to? (null = not supported) */
function overUnderKey(n) {
  if (['goals over/under', 'over/under', 'over/under line'].includes(n)) return 'over_under';
  if (n === 'goals over/under first half') return 'ht_over_under';
  if (n.includes('corner') && /over|total/.test(n) && !BAD_WORDS.test(n)) return 'corners_ou';
  if (n.includes('card') && /over|total/.test(n) && !BAD_WORDS.test(n)) return 'cards_ou';
  return null;
}

/** Map one provider "bet" (market) to our market keys. Unsupported markets return []. */
function normalizeBet(betName, values) {
  const n = String(betName || '').toLowerCase().trim();
  const out = [];
  const push = (market_key, outcome_key, odd, line = 0) => { const o = num(odd); if (o) out.push({ market_key, outcome_key, line, odds: o }); };
  const ouKey = overUnderKey(n);
  for (const v of values || []) {
    if (v.suspended === true) continue;
    const val = String(v.value || '').trim();
    const low = val.toLowerCase();
    if (['match winner', 'fulltime result', '1x2'].includes(n)) {
      const k = { home: '1', draw: 'X', away: '2' }[low];
      if (k) push('1x2', k, v.odd);
    } else if (['first half winner', '1st half winner', '1st half result'].includes(n)) {
      const k = { home: '1', draw: 'X', away: '2' }[low];
      if (k) push('ht_1x2', k, v.odd);
    } else if (n === 'double chance') {
      const k = { 'home/draw': '1X', 'home/away': '12', 'draw/away': 'X2' }[low];
      if (k) push('double_chance', k, v.odd);
    } else if (ouKey) {
      const m = /^(over|under)\s*([0-9]+(?:\.[0-9]+)?)?$/i.exec(val);
      if (!m) continue;
      const line = Number(m[2] !== undefined ? m[2] : v.handicap);
      if (Number.isFinite(line) && line >= 0.5 && line <= LINE_RANGE[ouKey] && (line * 2) % 2 === 1) push(ouKey, m[1].toLowerCase(), v.odd, line);
    } else if (['both teams score', 'both teams to score'].includes(n)) {
      if (low === 'yes' || low === 'no') push('btts', low, v.odd);
    } else if (['draw no bet', 'home/away'].includes(n)) {
      const k = { home: '1', away: '2' }[low];
      if (k) push('dnb', k, v.odd);
    } else if (n === 'odd/even') {
      if (low === 'odd' || low === 'even') push('odd_even', low, v.odd);
    }
  }
  return out;
}

/** Corners and cards for a finished match (costs one request). Returns null values when the provider has none. */
async function fetchMatchStats(ref) {
  const j = await call('/fixtures/statistics', { fixture: ref });
  if (j.response.length < 2) return null;
  let corners = null, yellow = null, red = null;
  for (const team of j.response) {
    for (const st of team.statistics || []) {
      const v = Number(st.value) || 0;
      if (st.type === 'Corner Kicks') corners = (corners || 0) + v;
      if (st.type === 'Yellow Cards') yellow = (yellow || 0) + v;
      if (st.type === 'Red Cards') red = (red || 0) + v;
    }
  }
  return { corners, cards: yellow === null && red === null ? null : (yellow || 0) + (red || 0) };
}

function rowsFromPrematch(item) {
  const bk = (item.bookmakers || [])[0];
  if (!bk) return [];
  return (bk.bets || []).flatMap((b) => normalizeBet(b.name, b.values));
}
function rowsFromLive(item) {
  return (item.odds || []).flatMap((b) => normalizeBet(b.name, b.values));
}

/** Pre-match odds for a date, as Map(fixtureRef -> rows). Pages are capped to protect the budget. */
async function fetchOddsForDate(date, { league, season, maxPages } = {}) {
  const map = new Map();
  const pageLimit = Math.min(maxPages || cfg.maxOddsPages, cfg.maxOddsPages);
  let page = 1, total = 1;
  while (page <= total && page <= pageLimit) {
    const j = await call('/odds', { date, league, season, page: String(page), bookmaker: cfg.bookmakerId });
    total = (j.paging && Number(j.paging.total)) || 1;
    for (const item of j.response) {
      const rows = rowsFromPrematch(item);
      if (rows.length) map.set(String(item.fixture.id), rows);
    }
    page++;
  }
  return map;
}
async function fetchLiveOdds() {
  const j = await call('/odds/live');
  const map = new Map();
  for (const item of j.response) {
    const rows = rowsFromLive(item);
    if (rows.length) map.set(String(item.fixture.id), rows);
  }
  return map;
}

module.exports = { name, fetchFixtures, fetchLiveFixtures, fetchOddsForDate, fetchLiveOdds, fetchMatchStats, usage, normalizeBet, normalizeFixture };
