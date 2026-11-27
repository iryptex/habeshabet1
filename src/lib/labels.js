'use strict';
/** Human-readable label for a selection (built on the server so every screen agrees). */
function selectionLabel(sel, match) {
  const h = match.home_name;
  const a = match.away_name;
  switch (sel.market_key) {
    case '1x2':
      return sel.outcome_key === '1' ? h : sel.outcome_key === '2' ? a : 'Draw';
    case 'double_chance':
      return { '1X': `${h} or draw`, '12': `${h} or ${a}`, X2: `${a} or draw` }[sel.outcome_key] || sel.outcome_key;
    case 'over_under':
    case 'ht_over_under':
    case 'corners_ou':
    case 'cards_ou':
      return `${sel.outcome_key === 'over' ? 'Over' : 'Under'} ${Number(sel.line)}`;
    case 'ht_1x2':
      return sel.outcome_key === '1' ? h : sel.outcome_key === '2' ? a : 'Draw';
    case 'odd_even':
      return sel.outcome_key === 'odd' ? 'Odd' : 'Even';
    case 'btts':
      return sel.outcome_key === 'yes' ? 'Yes' : 'No';
    case 'dnb':
      return sel.outcome_key === '1' ? h : a;
    default:
      return sel.outcome_key;
  }
}
module.exports = { selectionLabel };
