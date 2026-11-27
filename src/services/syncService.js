'use strict';
const config = require('../config');
const { query } = require('../db/pool');
const bus = require('../realtime/bus');
const { applyOdds } = require('./oddsService');
const betService = require('./betService');
const { logError } = require('./errorLog');
const cache = require('./cacheService');

const state = { provider: config.providerName, lastFixtures: null, lastOdds: null, lastLive: null, lastError: null };
const leagueCache = new Map();
// API-Football league ids of the best-known competitions, in display order (1 = first).
const TOP_LEAGUES = ['2', '39', '140', '135', '78', '61', '3', '848', '1', '4', '6', '9', '94', '88', '71', '128', '253', '307', '233', '363'];

const dateStr = (offsetDays) => new Date(Date.now() + offsetDays * 86400000).toISOString().slice(0, 10);

async function leagueId(source, l) {
  const k = `${source}:${l.ref}`;
  if (leagueCache.has(k)) return leagueCache.get(k);
  const r = await query(
    `INSERT INTO leagues (source, provider_ref, name, country, logo_url, sort_order) VALUES ($1,$2,$3,$4,$5,$6)
     ON CONFLICT (source, provider_ref) DO UPDATE SET name = EXCLUDED.name, country = EXCLUDED.country, logo_url = EXCLUDED.logo_url
     RETURNING id`,
    [source, l.ref, l.name, l.country, l.logo, TOP_LEAGUES.includes(l.ref) ? TOP_LEAGUES.indexOf(l.ref) + 1 : 100]
  );
  leagueCache.set(k, r.rows[0].id);
  return r.rows[0].id;
}

async function upsertFixtures(provider, items) {
  for (const f of items) {
    const lid = await leagueId(provider.name, f.league);
    // The WHERE clause means a row is only written (and returned) when something really changed.
    const r = await query(
      `INSERT INTO matches (source, provider_ref, league_id, home_name, away_name, home_logo, away_logo, kickoff, status, minute, home_score, away_score, meta)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13::jsonb)
       ON CONFLICT (source, provider_ref) DO UPDATE SET
         home_name = EXCLUDED.home_name, away_name = EXCLUDED.away_name, home_logo = EXCLUDED.home_logo, away_logo = EXCLUDED.away_logo,
         kickoff = EXCLUDED.kickoff, status = EXCLUDED.status, minute = EXCLUDED.minute,
         home_score = EXCLUDED.home_score, away_score = EXCLUDED.away_score, meta = matches.meta || EXCLUDED.meta, updated_at = now()
       WHERE (matches.status, matches.minute, matches.home_score, matches.away_score, matches.kickoff, matches.meta)
             IS DISTINCT FROM (EXCLUDED.status, EXCLUDED.minute, EXCLUDED.home_score, EXCLUDED.away_score, EXCLUDED.kickoff, matches.meta || EXCLUDED.meta)
         AND NOT matches.settled
       RETURNING id, status, minute, home_score, away_score`,
      [provider.name, f.ref, lid, f.home.name, f.away.name, f.home.logo, f.away.logo, f.kickoff, f.status, f.minute, f.homeScore, f.awayScore,
       JSON.stringify(Object.fromEntries(Object.entries({ htHome: f.htHome, htAway: f.htAway, season: f.league.season }).filter(([, v]) => v !== null)))]
    );
    if (r.rowCount) bus.emit('event', { type: 'match', matchId: r.rows[0].id, status: r.rows[0].status, minute: r.rows[0].minute, home_score: r.rows[0].home_score, away_score: r.rows[0].away_score });
  }
}

/**
 * Settle demo bets on matches the provider reports as finished or cancelled.
 * Corner/card bets need the match statistics (one extra request per match, tried up to 4 times);
 * if they never arrive, the bet waits and an admin can enter the numbers by hand.
 */
async function settleFinished(provider) {
  const r = await query("SELECT id, provider_ref, status, home_score, away_score, meta FROM matches WHERE NOT settled AND source <> 'sample' AND status IN ('finished','cancelled')");
  for (const m of r.rows) {
    try {
      if (m.status === 'cancelled') { await betService.cancelMatch(m.id); continue; }
      if (m.home_score === null || m.away_score === null) continue;
      let meta = m.meta || {};
      const needStats = await query("SELECT 1 FROM bet_legs WHERE match_id = $1 AND result = 'pending' AND market_key = ANY($2::text[]) LIMIT 1", [m.id, ['corners_ou', 'cards_ou']]);
      if (needStats.rowCount && (meta.corners == null || meta.cards == null) && (meta.statsTries || 0) < 4 && provider.fetchMatchStats) {
        const st = await provider.fetchMatchStats(m.provider_ref);
        const patch = { statsTries: (meta.statsTries || 0) + 1 };
        if (st && st.corners !== null) patch.corners = st.corners;
        if (st && st.cards !== null) patch.cards = st.cards;
        await query('UPDATE matches SET meta = meta || $2::jsonb WHERE id = $1', [m.id, JSON.stringify(patch)]);
        meta = { ...meta, ...patch };
      }
      await betService.settleMatch(m.id, m.home_score, m.away_score, meta);
    } catch (err) { await logError('settle', err); }
  }
}

async function applyOddsMap(provider, map, statusFilter) {
  if (!map.size) return;
  const refs = [...map.keys()];
  const r = await query(
    'SELECT id, provider_ref FROM matches WHERE source = $1 AND provider_ref = ANY($2::text[]) AND status = ANY($3::text[])',
    [provider.name, refs, statusFilter]
  );
  for (const m of r.rows) await applyOdds(m.id, map.get(m.provider_ref));
}

async function syncFixtures(provider) {
  for (let d = 0; d <= config.sync.daysAhead; d++) await upsertFixtures(provider, await provider.fetchFixtures(dateStr(d)));
  await upsertFixtures(provider, await provider.fetchFixtures(dateStr(-1))); // catches games that finished after midnight
  await settleFinished(provider);
  cache.del('matches:'); cache.del('leagues');
  state.lastFixtures = new Date().toISOString();
}

/**
 * Pre-match odds, spent wisely: first ask league by league (famous leagues first, at most
 * SYNC_ODDS_LEAGUES leagues per run), then one generic page per day for everything else.
 */
async function syncPrematchOdds(provider) {
  let left = config.sync.oddsLeaguesPerRun;
  for (let d = 0; d <= config.sync.daysAhead && left > 0; d++) {
    const date = dateStr(d);
    const from = `${date}T00:00:00Z`;
    const to = new Date(Date.parse(from) + 86400000).toISOString();
    const r = await query(
      `SELECT l.provider_ref AS ref, m.meta->>'season' AS season, min(l.sort_order) AS so
         FROM matches m JOIN leagues l ON l.id = m.league_id
        WHERE m.source = $1 AND m.status = 'scheduled' AND m.enabled AND l.enabled AND l.sort_order < 100
          AND m.kickoff >= $2::timestamptz AND m.kickoff < $3::timestamptz
        GROUP BY 1, 2 ORDER BY so LIMIT $4`,
      [provider.name, from, to, left]
    );
    for (const row of r.rows) {
      if (!row.season) continue; // season is learned during the next fixtures sync
      try {
        await applyOddsMap(provider, await provider.fetchOddsForDate(date, { league: row.ref, season: row.season }), ['scheduled']);
      } catch (err) {
        if (err.code === 'BUDGET') throw err;
        await logError('sync-odds-league', err);
      }
      left--;
    }
  }
  for (let d = 0; d <= config.sync.daysAhead; d++) {
    await applyOddsMap(provider, await provider.fetchOddsForDate(dateStr(d), { maxPages: 1 }), ['scheduled']);
  }
  state.lastOdds = new Date().toISOString();
}

async function syncLive(provider) {
  const live = await provider.fetchLiveFixtures();
  await upsertFixtures(provider, live);
  if (live.length) await applyOddsMap(provider, await provider.fetchLiveOdds(), ['live']);
  state.lastLive = new Date().toISOString();
}

/** Run a job forever; on failure, log it and retry later (backing off up to 10x). */
function loop(label, everyMs, job, startDelayMs = 1000) {
  let failures = 0;
  let timer;
  const run = async () => {
    try {
      await job();
      failures = 0;
      state.lastError = null;
    } catch (err) {
      failures++;
      state.lastError = `${label}: ${err.message}`;
      await logError(`sync-${label}`, err);
    }
    const mult = failures ? Math.min(10, 2 ** failures) : 1;
    timer = setTimeout(run, everyMs * mult);
  };
  timer = setTimeout(run, startDelayMs);
  return () => clearTimeout(timer);
}

function start(provider) {
  // Leagues saved earlier still have the default order: rank the famous ones (an admin's own ordering is never overwritten).
  TOP_LEAGUES.forEach((ref, i) => query('UPDATE leagues SET sort_order = $3 WHERE source = $1 AND provider_ref = $2 AND sort_order = 100', [provider.name, ref, i + 1]).catch(() => {}));
  // Real data replaces sample data: hide any sample fixtures still in the database.
  query("UPDATE matches SET enabled = false WHERE source = 'sample' AND enabled").catch(() => {});
  const stops = [
    loop('fixtures', config.sync.fixturesMinutes * 60000, () => syncFixtures(provider), 2000),
    loop('odds', config.sync.oddsMinutes * 60000, () => syncPrematchOdds(provider), 30000),
  ];
  if (config.sync.liveSeconds > 0) stops.push(loop('live', config.sync.liveSeconds * 1000, () => syncLive(provider), 60000));
  else console.log('[sync] Live updates are OFF (SYNC_LIVE_SECONDS=0). Set it to 60 or more on a paid plan.');
  return () => stops.forEach((s) => s());
}

module.exports = { start, state, syncFixtures, syncPrematchOdds, syncLive };
