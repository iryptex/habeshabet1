/* Bet maths shared by the browser and the server.
   Money is always whole cents. Odds are handled as integer "milli-odds" (1.85 -> 1850)
   so we never suffer from floating-point rounding errors. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.BetMath = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  function toMilli(odds) {
    return Math.round(Number(odds) * 1000);
  }
  function accumulatorOddsMilli(list) {
    let total = 1000;
    for (const o of list) total = Math.round((total * o) / 1000);
    return total;
  }
  function payoutCents(stakeCents, oddsMilli) {
    return Math.floor((stakeCents * oddsMilli) / 1000);
  }
  // "12.50" -> 1250. Returns null when the text is not a valid amount.
  function parseMoneyToCents(text) {
    const s = String(text == null ? '' : text).trim();
    if (!/^\d{1,9}(\.\d{1,2})?$/.test(s)) return null;
    const [whole, frac = ''] = s.split('.');
    return Number(whole) * 100 + Number((frac + '00').slice(0, 2));
  }
  function formatCents(cents) {
    return (Number(cents) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }
  function formatOdds(odds) {
    return Number(odds).toFixed(2);
  }
  return { toMilli, accumulatorOddsMilli, payoutCents, parseMoneyToCents, formatCents, formatOdds };
});
