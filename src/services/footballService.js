'use strict';
const { query } = require('../db/pool');
const { AppError } = require('../lib/errors');
const cache = require('./cacheService');

const LINE_MARKETS = new Set(['over_under', 'ht_over_under', 'corners_ou', 'cards_ou']);
const escapeLike = (s) => s.replace(/[\\%_]/g, (m) => '\\' + m);

function shapeMatch(r, odds1x2 = []) {
  return {
    id: r.id,
    league: { id: r.league_id, name: r.league_name, country: r.country },
    home: { name: r.home_name, logo: r.home_logo },
    away: { name: r.away_name, logo: r.away_logo },
    kickoff: r.kickoff,
    status: r.status,
    minute: r.minute,
    score: { home: r.home_score, away: r.away_score },
    featured: r.featured,
    isSample: r.source === 'sample',
    odds1x2,
  };
}

async function listMatches(f) {
  const key = 'matches:' + JSON.stringify(f);
  return cache.wrap(key, 2000, async () => {
    const where = ['m.enabled', 'l.enabled'];
    const p = [];
    if (f.status === 'live') where.push("m.status = 'live'");
    else if (f.status === 'upcoming') where.push("m.status = 'scheduled'");
    else if (f.status === 'finished') where.push("m.status = 'finished'");
    else where.push("m.status IN ('live','scheduled')");
    if (f.leagueId) { p.push(f.leagueId); where.push(`m.league_id = $${p.length}`); }
    if (f.country) { p.push(f.country); where.push(`l.country = $${p.length}`); }
    if (f.featured) where.push('m.featured');
    if (f.withOdds) where.push("EXISTS (SELECT 1 FROM selections s WHERE s.match_id = m.id AND s.active AND s.market_key = '1x2')");
    if (f.q) {
      p.push('%' + escapeLike(f.q) + '%');
      const n = p.length;
      where.push(`(m.home_name ILIKE $${n} OR m.away_name ILIKE $${n} OR l.name ILIKE $${n})`);
    }
    p.push(f.limit, f.offset);
    const order = f.status === 'finished' ? 'm.kickoff DESC' : "(m.status = 'live') DESC, l.sort_order ASC, m.kickoff ASC, m.id";
    const rows = await query(
      `SELECT m.*, l.name AS league_name, l.country, l.sort_order
         FROM matches m JOIN leagues l ON l.id = m.league_id
        WHERE ${where.join(' AND ')}
        ORDER BY ${order} LIMIT $${p.length - 1} OFFSET $${p.length}`,
      p
    );
    const ids = rows.rows.map((r) => r.id);
    const odds = new Map();
    if (ids.length) {
      const sel = await query(
        "SELECT id, match_id, outcome_key, odds, active FROM selections WHERE match_id = ANY($1::bigint[]) AND market_key = '1x2' AND active",
        [ids]
      );
      for (const s of sel.rows) {
        if (!odds.has(s.match_id)) odds.set(s.match_id, []);
        odds.get(s.match_id).push({ id: s.id, outcome: s.outcome_key, odds: s.odds });
      }
    }
    return rows.rows.map((r) => shapeMatch(r, odds.get(r.id) || []));
  });
}

async function getMatch(id) {
  const m = await query(
    `SELECT m.*, l.name AS league_name, l.country FROM matches m JOIN leagues l ON l.id = m.league_id
      WHERE m.id = $1 AND m.enabled AND l.enabled`,
    [id]
  );
  if (!m.rowCount) throw new AppError(404, 'NOT_FOUND', 'Match not found.');
  const sel = await query(
    `SELECT s.id, s.market_key, s.outcome_key, s.line, s.odds, ms.label AS market_label
       FROM selections s JOIN market_settings ms ON ms.market_key = s.market_key
      WHERE s.match_id = $1 AND s.active AND ms.enabled
      ORDER BY ms.sort_order, s.line,
               array_position(ARRAY['1','X','2','1X','12','X2','over','under','yes','no','odd','even']::text[], s.outcome_key)`,
    [id]
  );
  const { selectionLabel } = require('../lib/labels');
  const markets = [];
  for (const s of sel.rows) {
    let mk = markets.find((x) => x.key === s.market_key && x.line === s.line);
    if (!mk) {
      mk = { key: s.market_key, label: LINE_MARKETS.has(s.market_key) ? `${s.market_label} ${s.line}` : s.market_label, line: s.line, selections: [] };
      markets.push(mk);
    }
    mk.selections.push({ id: s.id, outcome: s.outcome_key, label: selectionLabel(s, m.rows[0]), odds: s.odds });
  }
  return { ...shapeMatch(m.rows[0]), markets };
}

async function listLeagues() {
  return cache.wrap('leagues', 5000, async () => {
    const r = await query(
      `SELECT l.id, l.name, l.country, l.logo_url, l.sort_order,
              count(m.id) FILTER (WHERE m.status IN ('live','scheduled'))::int AS matches,
              count(m.id) FILTER (WHERE m.status = 'live')::int AS live
         FROM leagues l LEFT JOIN matches m ON m.league_id = l.id AND m.enabled
        WHERE l.enabled
        GROUP BY l.id
       HAVING count(m.id) FILTER (WHERE m.status IN ('live','scheduled')) > 0
        ORDER BY l.sort_order, l.country, l.name`
    );
    return r.rows;
  });
}

async function getMeta(syncState) {
  const r = await query(
    `SELECT count(*) FILTER (WHERE status = 'live' AND enabled)::int AS live,
            count(*) FILTER (WHERE status = 'scheduled' AND enabled)::int AS upcoming,
            count(*) FILTER (WHERE source = 'sample' AND enabled AND status IN ('live','scheduled'))::int AS sample_visible
       FROM matches`
  );
  return { ...r.rows[0], isSample: r.rows[0].sample_visible > 0, sync: syncState };
}

module.exports = { listMatches, getMatch, listLeagues, getMeta };
