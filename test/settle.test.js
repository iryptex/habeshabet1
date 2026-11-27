'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { gradeSelection: g, settleBet } = require('../src/lib/settle');

test('1X2 and double chance', () => {
  assert.equal(g({ market_key: '1x2', outcome_key: '1' }, 2, 1), 'won');
  assert.equal(g({ market_key: '1x2', outcome_key: 'X' }, 2, 1), 'lost');
  assert.equal(g({ market_key: '1x2', outcome_key: 'X' }, 0, 0), 'won');
  assert.equal(g({ market_key: 'double_chance', outcome_key: '1X' }, 0, 0), 'won');
  assert.equal(g({ market_key: 'double_chance', outcome_key: '12' }, 1, 1), 'lost');
  assert.equal(g({ market_key: 'double_chance', outcome_key: 'X2' }, 0, 3), 'won');
});

test('over/under, btts, draw no bet', () => {
  assert.equal(g({ market_key: 'over_under', outcome_key: 'over', line: 2.5 }, 2, 1), 'won');
  assert.equal(g({ market_key: 'over_under', outcome_key: 'under', line: 2.5 }, 2, 1), 'lost');
  assert.equal(g({ market_key: 'over_under', outcome_key: 'over', line: 2 }, 1, 1), 'void');
  assert.equal(g({ market_key: 'btts', outcome_key: 'yes' }, 1, 0), 'lost');
  assert.equal(g({ market_key: 'btts', outcome_key: 'no' }, 1, 0), 'won');
  assert.equal(g({ market_key: 'dnb', outcome_key: '1' }, 1, 1), 'void');
  assert.equal(g({ market_key: 'dnb', outcome_key: '2' }, 0, 1), 'won');
});

test('bet settlement', () => {
  const leg = (result, o) => ({ result, oddsMilli: o });
  assert.deepEqual(settleBet([leg('won', 2000), leg('pending', 1500)], 1000), null);
  assert.deepEqual(settleBet([leg('lost', 2000), leg('pending', 1500)], 1000), { status: 'lost', payoutCents: 0 });
  assert.deepEqual(settleBet([leg('won', 2000), leg('won', 1500)], 1000), { status: 'won', payoutCents: 3000 });
  assert.deepEqual(settleBet([leg('won', 2000), leg('void', 1500)], 1000), { status: 'won', payoutCents: 2000 });
  assert.deepEqual(settleBet([leg('void', 2000)], 1000), { status: 'void', payoutCents: 1000 });
});

test('new markets: odd/even, first half, corners, cards', () => {
  assert.equal(g({ market_key: 'odd_even', outcome_key: 'odd' }, 2, 1), 'won');
  assert.equal(g({ market_key: 'odd_even', outcome_key: 'odd' }, 0, 0), 'lost');
  assert.equal(g({ market_key: 'ht_1x2', outcome_key: '1' }, 0, 2, { htHome: 1, htAway: 0 }), 'won');
  assert.equal(g({ market_key: 'ht_1x2', outcome_key: 'X' }, 3, 0), 'pending'); // half-time score unknown
  assert.equal(g({ market_key: 'ht_over_under', outcome_key: 'over', line: 0.5 }, 1, 0, { htHome: 0, htAway: 0 }), 'lost');
  assert.equal(g({ market_key: 'corners_ou', outcome_key: 'over', line: 9.5 }, 0, 0, { corners: 11 }), 'won');
  assert.equal(g({ market_key: 'corners_ou', outcome_key: 'under', line: 9.5 }, 0, 0), 'pending');
  assert.equal(g({ market_key: 'cards_ou', outcome_key: 'under', line: 3.5 }, 0, 0, { cards: 3 }), 'won');
  assert.equal(g({ market_key: 'cards_ou', outcome_key: 'over', line: 3 }, 0, 0, { cards: 3 }), 'void');
});
