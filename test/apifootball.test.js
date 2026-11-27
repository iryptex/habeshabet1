'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { normalizeBet, normalizeFixture } = require('../src/providers/apiFootball');

test('maps the five supported markets and ignores the rest', () => {
  const mw = normalizeBet('Match Winner', [{ value: 'Home', odd: '1.50' }, { value: 'Draw', odd: '4.00' }, { value: 'Away', odd: '6.5' }]);
  assert.deepEqual(mw.map((r) => [r.outcome_key, r.odds]), [['1', 1.5], ['X', 4], ['2', 6.5]]);
  assert.equal(normalizeBet('Double Chance', [{ value: 'Home/Draw', odd: '1.2' }])[0].outcome_key, '1X');
  const ou = normalizeBet('Goals Over/Under', [{ value: 'Over 2.5', odd: '1.9' }, { value: 'Under 2.5', odd: '1.9' }, { value: 'Over 2.0', odd: '1.5' }, { value: 'Over 2.25', odd: '1.7' }]);
  assert.deepEqual(ou.map((r) => [r.outcome_key, r.line]), [['over', 2.5], ['under', 2.5]]); // whole and quarter lines skipped
  assert.equal(normalizeBet('Both Teams Score', [{ value: 'Yes', odd: '1.8' }])[0].market_key, 'btts');
  assert.equal(normalizeBet('Asian Handicap', [{ value: 'Home -1', odd: '2.0' }]).length, 0);
  assert.equal(normalizeBet('Goals Over/Under First Half', [{ value: 'Over 0.5', odd: '1.5' }])[0].market_key, 'ht_over_under');
  assert.equal(normalizeBet('First Half Winner', [{ value: 'Draw', odd: '2.1' }])[0].market_key, 'ht_1x2');
  assert.equal(normalizeBet('Total Corners', [{ value: 'Over 9.5', odd: '1.9' }, { value: 'Under 9.5', odd: '1.9' }])[1].market_key, 'corners_ou');
  assert.equal(normalizeBet('Cards Over Under', [{ value: 'Over 4.5', odd: '2.0' }])[0].market_key, 'cards_ou');
  assert.equal(normalizeBet('Odd/Even', [{ value: 'Odd', odd: '1.9' }])[0].market_key, 'odd_even');
  assert.equal(normalizeBet('Home Team Total Corners', [{ value: 'Over 4.5', odd: '1.9' }]).length, 0);
  assert.equal(normalizeBet('Goals Over/Under - Second Half', [{ value: 'Over 0.5', odd: '1.5' }]).length, 0);
});

test('rejects invalid or suspended odds', () => {
  assert.equal(normalizeBet('Match Winner', [{ value: 'Home', odd: '0.9' }, { value: 'Draw', odd: 'abc' }, { value: 'Away', odd: '3', suspended: true }]).length, 0);
});

test('fixture status mapping and malformed rows', () => {
  const base = { fixture: { id: 7, date: '2026-12-01T15:00:00+00:00', status: { short: '2H', elapsed: 63 } }, league: { id: 1, name: 'L', country: 'C' }, teams: { home: { name: 'A' }, away: { name: 'B' } }, goals: { home: 1, away: 0 } };
  const f = normalizeFixture(base);
  assert.equal(f.status, 'live'); assert.equal(f.minute, 63); assert.equal(f.homeScore, 1);
  assert.equal(normalizeFixture({ ...base, fixture: { ...base.fixture, status: { short: 'FT' } } }).status, 'finished');
  assert.equal(normalizeFixture({ ...base, league: { id: 2, name: 'CL', country: 'World', season: 2026 } }).league.season, '2026');
  assert.equal(normalizeFixture({ nonsense: true }), null);
});
