'use strict';
const { accumulatorOddsMilli, payoutCents } = require('./betMath');

const missing = (v) => v === null || v === undefined;

/**
 * Decide whether one selection won, lost or is void, given the final score.
 * extra = { htHome, htAway, corners, cards } (from the match record).
 * Returns 'pending' when the needed number is not known yet (the bet then waits).
 */
function gradeSelection(sel, homeScore, awayScore, extra = {}) {
  const total = homeScore + awayScore;
  const side = (h, a) => (h > a ? '1' : h < a ? '2' : 'X');
  const overUnder = (value) => {
    const line = Number(sel.line);
    if (value === line) return 'void'; // push
    return (sel.outcome_key === 'over') === value > line ? 'won' : 'lost';
  };
  switch (sel.market_key) {
    case '1x2':
      return sel.outcome_key === side(homeScore, awayScore) ? 'won' : 'lost';
    case 'double_chance':
      return sel.outcome_key.includes(side(homeScore, awayScore)) ? 'won' : 'lost';
    case 'over_under':
      return overUnder(total);
    case 'btts':
      return (sel.outcome_key === 'yes') === (homeScore > 0 && awayScore > 0) ? 'won' : 'lost';
    case 'dnb':
      if (homeScore === awayScore) return 'void';
      return sel.outcome_key === side(homeScore, awayScore) ? 'won' : 'lost';
    case 'odd_even':
      return (sel.outcome_key === 'odd') === (total % 2 === 1) ? 'won' : 'lost';
    case 'ht_1x2':
      if (missing(extra.htHome) || missing(extra.htAway)) return 'pending';
      return sel.outcome_key === side(extra.htHome, extra.htAway) ? 'won' : 'lost';
    case 'ht_over_under':
      if (missing(extra.htHome) || missing(extra.htAway)) return 'pending';
      return overUnder(extra.htHome + extra.htAway);
    case 'corners_ou':
      return missing(extra.corners) ? 'pending' : overUnder(extra.corners);
    case 'cards_ou':
      return missing(extra.cards) ? 'pending' : overUnder(extra.cards);
    default:
      throw new Error(`Unknown market ${sel.market_key}`);
  }
}

/**
 * legs: [{ result: 'pending'|'won'|'lost'|'void', oddsMilli }]
 * Returns null while the bet is still undecided, otherwise { status, payoutCents }.
 */
function settleBet(legs, stakeCents) {
  if (legs.some((l) => l.result === 'lost')) return { status: 'lost', payoutCents: 0 };
  if (legs.some((l) => l.result === 'pending')) return null;
  const won = legs.filter((l) => l.result === 'won');
  if (won.length === 0) return { status: 'void', payoutCents: stakeCents };
  const odds = accumulatorOddsMilli(won.map((l) => l.oddsMilli));
  return { status: 'won', payoutCents: payoutCents(stakeCents, odds) };
}

module.exports = { gradeSelection, settleBet };
