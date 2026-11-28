(() => {
  'use strict';
  const BM = window.BetMath;
  const $ = (s, r = document) => r.querySelector(s);

  // ---------- state ----------
  const state = {
    config: { currencyLabel: 'DEMO', minStakeCents: 100, maxStakeCents: 1000000, maxLegs: 15 },
    me: null, balance: 0, leagues: [], meta: {},
    slip: [], mode: 'single', stake: '100', slipKey: null, busy: false, slipError: '',
  };
  const oddsEls = new Map();   // selection id -> Set of odds buttons on screen
  const liveEls = new Map();   // match id -> Set of functions that update score/minute
  let renderToken = 0;
  let shownBalance = null;

  // ---------- tiny SVG icon builder (createElementNS + setAttribute only, no innerHTML) ----------
  function svgIcon(parts) {
    const NS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('class', 'hb-menu-icon-svg');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '1.8');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    for (const [tag, attrs] of parts) {
      const el = document.createElementNS(NS, tag);
      for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
      svg.appendChild(el);
    }
    return svg;
  }
  const MENU_ICONS = {
    promo: [['circle', { cx: 7, cy: 7, r: 2.5 }], ['circle', { cx: 17, cy: 17, r: 2.5 }], ['line', { x1: 18, y1: 6, x2: 6, y2: 18 }]],
    invite: [['circle', { cx: 9, cy: 8, r: 3 }], ['path', { d: 'M3.5 20c0-3.6 2.8-6 5.9-6 1 0 1.9.15 2.7.45' }], ['line', { x1: 17.5, y1: 8, x2: 17.5, y2: 14 }], ['line', { x1: 14.5, y1: 11, x2: 20.5, y2: 11 }]],
    password: [['rect', { x: 5, y: 11, width: 14, height: 9, rx: 2 }], ['path', { d: 'M8 11V7a4 4 0 0 1 8 0v4' }], ['circle', { cx: 12, cy: 15.2, r: 1.1, fill: 'currentColor', stroke: 'none' }]],
    messages: [['rect', { x: 3, y: 5, width: 18, height: 14, rx: 2 }], ['path', { d: 'M3.5 6.5 12 13l8.5-6.5' }]],
    transactions: [['rect', { x: 5, y: 3, width: 14, height: 18, rx: 2 }], ['line', { x1: 8, y1: 8, x2: 16, y2: 8 }], ['line', { x1: 8, y1: 12, x2: 16, y2: 12 }], ['line', { x1: 8, y1: 16, x2: 12.5, y2: 16 }]],
    sport: [['circle', { cx: 12, cy: 12, r: 9 }], ['path', { d: 'M12 8.3 15 10.4l-1.1 3.4h-3.8L9 10.4z' }], ['line', { x1: 12, y1: 3, x2: 12, y2: 8.3 }], ['line', { x1: 3.6, y1: 9, x2: 9, y2: 10.4 }], ['line', { x1: 6.1, y1: 18.5, x2: 10.1, y2: 13.8 }], ['line', { x1: 17.9, y1: 18.5, x2: 13.9, y2: 13.8 }], ['line', { x1: 20.4, y1: 9, x2: 15, y2: 10.4 }]],
    game: [['rect', { x: 3, y: 9, width: 18, height: 8, rx: 4 }], ['line', { x1: 7, y1: 11, x2: 7, y2: 15 }], ['line', { x1: 5, y1: 13, x2: 9, y2: 13 }], ['circle', { cx: 16, cy: 12, r: 1, fill: 'currentColor', stroke: 'none' }], ['circle', { cx: 18.3, cy: 14, r: 1, fill: 'currentColor', stroke: 'none' }]],
    support: [['path', { d: 'M4 14.5v-2a8 8 0 0 1 16 0v2' }], ['rect', { x: 2.2, y: 13, width: 4, height: 6.5, rx: 2 }], ['rect', { x: 17.8, y: 13, width: 4, height: 6.5, rx: 2 }]],
    logout: [['path', { d: 'M9 20H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h3' }], ['path', { d: 'M15 16l4.5-4-4.5-4' }], ['line', { x1: 19.5, y1: 12, x2: 8.5, y2: 12 }]],
  };
  function menuIcon(key) { return svgIcon(MENU_ICONS[key] || []); }

  // ---------- tiny DOM helper (never uses innerHTML, so user text can't inject HTML) ----------
  function h(tag, props, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(props || {})) {
      if (v == null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else if (k === 'dataset') Object.assign(el.dataset, v);
      else el.setAttribute(k, v === true ? '' : v);
    }
    for (const kid of kids.flat(Infinity)) {
      if (kid == null || kid === false) continue;
      el.append(typeof kid === 'object' ? kid : String(kid));
    }
    return el;
  }
  const cookie = (n) => (document.cookie.split('; ').find((c) => c.startsWith(n + '=')) || '').split('=')[1];
  const money = (c) => BM.formatCents(c);
  const esc = encodeURIComponent;

  function countUp(el, from, to, ms, fmt) {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches || from === to) { el.textContent = fmt(to); return; }
    const t0 = performance.now();
    const step = (t) => {
      const k = Math.min(1, (t - t0) / ms);
      el.textContent = fmt(from + (to - from) * (1 - Math.pow(1 - k, 3)));
      if (k < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }
  function confetti() {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const box = h('div', { class: 'confetti', 'aria-hidden': 'true' });
    const colors = ['var(--color-primary)', 'var(--color-secondary)', 'var(--stripe-3)', '#ffffff'];
    for (let i = 0; i < 40; i++) {
      const p = h('i', {});
      p.style.setProperty('--x', (Math.random() * 2 - 1) * 280 + 'px');
      p.style.setProperty('--y', -(140 + Math.random() * 240) + 'px');
      p.style.setProperty('--r', Math.random() * 720 + 'deg');
      p.style.setProperty('--d', Math.random() * 0.2 + 's');
      p.style.background = colors[i % 4];
      box.append(p);
    }
    document.body.append(box);
    setTimeout(() => box.remove(), 1900);
  }
  const withDelay = (i, el) => { el.style.setProperty('--i', Math.min(i, 10)); return el; };
  const skeleton = () => h('div', { class: 'skeleton-wrap', 'aria-label': 'Loading' },
    h('div', { class: 'skel skel-hero' }), ...[0, 1].map(() => h('div', { class: 'panel league-group' }, h('div', { class: 'skel skel-head' }), ...[0, 1, 2, 3].map(() => h('div', { class: 'skel skel-row' })))));

  function toast(msg, kind = '', duration = null) {
    const t = h('div', { class: 'toast ' + kind, role: 'status' }, msg);
    $('#toasts').append(t);
    const delay = typeof duration === 'number' ? duration : 1400;
    setTimeout(() => { t.classList.add('out'); setTimeout(() => t.remove(), 220); }, delay);
  }

  async function api(path, { method = 'GET', body } = {}) {
    const opts = { method, credentials: 'same-origin', headers: { Accept: 'application/json' } };
    if (method !== 'GET') {
      opts.headers['Content-Type'] = 'application/json';
      opts.headers['X-CSRF-Token'] = cookie('hb_csrf') || '';
      opts.body = JSON.stringify(body || {});
    }
    let res;
    try { res = await fetch(path, opts); } catch (_) { throw Object.assign(new Error('Cannot reach the server. Check your connection.'), { code: 'NETWORK' }); }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const e = data.error || {};
      throw Object.assign(new Error(e.message || 'Something went wrong.'), { code: e.code || 'ERROR', details: e.details, status: res.status });
    }
    return data;
  }

  // ---------- formatting ----------
  const dayFmt = new Intl.DateTimeFormat(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
  const timeFmt = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit' });
  const fullFmt = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  const shortDateFmt = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  function whenCell(m) {
    if (m.status === 'live') return h('div', { class: 'when' }, h('span', { class: 'live-tag' }, 'LIVE'), h('br'), h('span', { dataset: { minute: m.id } }, m.minute != null ? m.minute + "'" : ''));
    const d = new Date(m.kickoff);
    const today = new Date().toDateString() === d.toDateString();
    return h('div', { class: 'when' }, today ? 'Today' : dayFmt.format(d), h('br'), timeFmt.format(d));
  }
  function hue(str) { let x = 0; for (const ch of str) x = (x * 31 + ch.charCodeAt(0)) >>> 0; return x % 360; }
  // Team crest: the provider's logo when we have one, otherwise a coloured badge with initials.
  function initialsBadge(t, size) {
    const el = h('span', { class: 'crest ' + size, 'aria-hidden': 'true' }, t.name.split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase());
    el.style.background = `linear-gradient(135deg, hsl(${hue(t.name)} 55% 42%), hsl(${(hue(t.name) + 40) % 360} 60% 28%))`;
    return el;
  }
  function crest(t, size = '') {
    if (t.logo && /^https?:\/\//.test(t.logo)) {
      // If the provider's crest image 404s or fails to decode, swap in the initials badge in place rather than leaving a broken image icon.
      return h('img', { class: 'crest ' + size, src: t.logo, alt: '', loading: 'lazy', onerror: (e) => { e.target.replaceWith(initialsBadge(t, size)); } });
    }
    return initialsBadge(t, size);
  }
  const leagueBadge = (name) => crest({ name: name.replace(' (sample)', '') }, 'sm');
  const sampleBadge = () => h('span', { class: 'badge sample-badge', title: 'Fictional teams and simulated odds' }, 'Sample data');

  // ---------- odds buttons ----------
  const inSlip = (id) => state.slip.some((s) => s.selectionId === id);
  function reg(map, key, val) { if (!map.has(key)) map.set(key, new Set()); map.get(key).add(val); }

  function oddsBtn(sel, ctx, showLabel) {
    const id = sel.id;
    const on = inSlip(id);
    const b = h('button', { class: 'odds' + (on ? ' on' : ''), type: 'button', 'aria-pressed': String(on), dataset: { sel: id },
      'aria-label': `${ctx.label} at ${BM.formatOdds(sel.odds)}`, onclick: () => toggleSelection({ id, odds: sel.odds }, ctx) },
      showLabel ? h('span', { class: 'odds-label' }, ctx.label) : null,
      h('span', { class: 'odds-val' }, BM.formatOdds(sel.odds)));
    b._odds = Number(sel.odds);
    reg(oddsEls, id, b);
    return b;
  }
  const emptyOdds = () => h('button', { class: 'odds', type: 'button', disabled: true }, h('span', { class: 'odds-val' }, '-'));

  function syncOddsButtons() {
    for (const [id, set] of oddsEls) for (const b of set) { const on = inSlip(id); if (on && !b.classList.contains('on')) { b.classList.add('pop'); setTimeout(() => b.classList.remove('pop'), 350); } b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); }
  }
  function patchOdds(b, c) {
    if (!c.active) { b.disabled = true; b.classList.remove('on'); return; }
    b.disabled = false;
    const dir = c.odds > b._odds ? 'flash-up' : c.odds < b._odds ? 'flash-down' : null;
    b._odds = c.odds;
    b.querySelector('.odds-val').textContent = BM.formatOdds(c.odds);
    if (dir) { b.classList.remove('flash-up', 'flash-down'); b.classList.add(dir); setTimeout(() => b.classList.remove(dir), 3000); }
  }

  // ---------- bet slip ----------
  function toggleSelection(sel, ctx) {
    const existing = state.slip.findIndex((s) => s.selectionId === sel.id);
    if (existing >= 0) state.slip.splice(existing, 1);
    else {
      // Choosing another outcome of the same market in the same match replaces the old pick.
      state.slip = state.slip.filter((s) => !(s.matchId === ctx.matchId && s.marketKey === ctx.marketKey && s.line === ctx.line));
      if (state.slip.length >= state.config.maxLegs) return toast(`The slip holds up to ${state.config.maxLegs} selections.`, 'error');
      state.slip.push({ selectionId: sel.id, matchId: ctx.matchId, matchLabel: ctx.matchLabel, marketKey: ctx.marketKey, line: ctx.line, marketLabel: ctx.marketLabel, label: ctx.label, odds: Number(sel.odds), changed: false, off: false, isNew: true });
    }
    // One selection stands alone as a single bet. Two or more are combined into one
    // multi-leg accumulator by default (odds multiplied together, one ticket, one stake)
    // rather than being placed as several separate single bets.
    state.mode = state.slip.length < 2 ? 'single' : 'accumulator';
    state.slipKey = null; state.slipError = '';
    syncOddsButtons(); renderSlip();
    if (existing < 0 && window.matchMedia('(max-width: 1180px)').matches) toast('Added to bet slip', '', 1100);
  }

  function slipCalc() {
    const items = state.slip, n = items.length, problems = [];
    const stakeCents = BM.parseMoneyToCents(state.stake);
    const mode = n < 2 ? 'single' : state.mode;
    const c = state.config;
    if (items.some((i) => i.off)) problems.push('Remove selections that are no longer available.');
    if (mode === 'accumulator' && new Set(items.map((i) => i.matchId)).size < n) problems.push('A combined bet needs a different match for each selection. Remove one of the clashing picks.');
    let totalOdds = null, bets = n, ret = 0, totalStake = 0;
    if (stakeCents == null) { if (state.stake !== '') problems.push('Enter an amount like 10.00'); }
    else {
      if (stakeCents < c.minStakeCents) problems.push(`Minimum stake is ${money(c.minStakeCents)}`);
      if (stakeCents > c.maxStakeCents) problems.push(`Maximum stake is ${money(c.maxStakeCents)}`);
    }
    const ms = items.map((i) => BM.toMilli(i.odds));
    if (mode === 'accumulator') { totalOdds = BM.accumulatorOddsMilli(ms); bets = 1; }
    if (stakeCents != null) {
      ret = mode === 'accumulator' ? BM.payoutCents(stakeCents, totalOdds) : ms.reduce((a, m) => a + BM.payoutCents(stakeCents, m), 0);
      totalStake = stakeCents * bets;
      if (state.me && totalStake > state.balance) problems.push('Not enough demo credits.');
    }
    if (totalOdds && totalOdds > c.maxTotalOddsMilli) problems.push('Total odds are above the allowed maximum.');
    return { mode, stakeCents, totalOdds, bets, ret, totalStake, problems, valid: n > 0 && stakeCents != null && problems.length === 0 };
  }

  function renderSlip() {
    const el = $('#slip');
    const n = state.slip.length;
    $('#slip-count').textContent = String(n);
    const mBadge = $('#m-slip-badge'); if (mBadge) mBadge.textContent = String(n);
    renderMobileBottomBar();

    if (!state.stake) state.stake = '100';

    el.replaceChildren(
      h('div', { class: 'shamo-slip-head' },
        h('div', { class: 'shamo-slip-title-wrap' },
          h('span', { class: 'shamo-slip-icon' }, '🧾'),
          h('div', {},
            h('h2', { class: 'shamo-slip-title' }, 'Bet Slip'),
            n > 0 ? h('span', { class: 'shamo-slip-badge-count' }, `${n} Selection${n > 1 ? 's' : ''}`) : null)),
        h('div', { class: 'shamo-slip-actions' },
          n > 0 ? h('button', { class: 'shamo-slip-clear-btn', type: 'button', onclick: () => { state.slip = []; state.mode = 'single'; state.stake = '100'; state.slipError = ''; syncOddsButtons(); renderSlip(); } }, 'Clear All') : null,
          h('button', { class: 'shamo-slip-down-btn', type: 'button', onclick: () => el.classList.remove('open'), 'aria-label': 'Close slip' }, '∨'))),
      h('div', { class: 'slip-body shamo-slip-body', id: 'slip-body' }));

    if (!n) {
      $('#slip-body').append(
        h('div', { class: 'shamo-slip-empty' },
          h('div', { class: 'shamo-empty-icon' }, '🎟️'),
          h('p', { class: 'shamo-empty-text' }, 'Your bet slip is empty.'),
          h('p', { class: 'muted small' }, 'Select any odds on live or upcoming matches to add a bet.')),
        betCheckerWidget()
      );
      return;
    }

    const multBonus = n > 1 ? `+${Math.min(30, n * 5)}% multibet bonus` : null;

    $('#slip-body').append(
      multBonus ? h('div', { class: 'shamo-multibet-banner' }, multBonus) : null,
      h('div', { id: 'slip-items', class: 'shamo-slip-items' }),
      h('div', { class: 'shamo-stake-section' },
        h('div', { class: 'shamo-total-odds-row' },
          h('span', { class: 'muted small' }, 'Total Odds'),
          h('strong', { id: 'shamo-calc-odds', class: 'shamo-calc-odds-val' }, '1.00'),
          multBonus ? h('span', { class: 'shamo-bonus-tag' }, multBonus) : null),
        h('div', { class: 'shamo-stake-input-group' },
          h('button', { class: 'shamo-stake-step-btn', type: 'button', onclick: () => adjustStake(-10) }, '−'),
          h('div', { class: 'shamo-stake-field' },
            h('span', { class: 'shamo-currency-prefix' }, 'ETB'),
            h('input', { id: 'stake', inputmode: 'decimal', autocomplete: 'off', placeholder: '100', value: state.stake, oninput: (e) => { state.stake = e.target.value.trim(); state.slipKey = null; refreshSlip(); } })),
          h('button', { class: 'shamo-stake-step-btn', type: 'button', onclick: () => adjustStake(10) }, '+')),
        h('div', { class: 'shamo-quick-chips' },
          ...['10', '20', '50', '100', '500', '1000'].map((amt) =>
            h('button', { class: 'shamo-chip-btn' + (state.stake === amt ? ' active' : ''), type: 'button', onclick: () => { state.stake = amt; const inp = $('#stake'); if (inp) inp.value = amt; state.slipKey = null; refreshSlip(); } }, amt)))),
      h('div', { class: 'shamo-payout-row' },
        h('span', { class: 'shamo-payout-label' }, 'NET PAYOUT'),
        h('strong', { id: 'shamo-payout-val', class: 'shamo-payout-val' }, '0.00 ETB')),
      h('p', { class: 'error-text', id: 'slip-err', role: 'alert' }),
      h('div', { class: 'shamo-slip-bottom-btns' },
        h('button', { class: 'btn shamo-book-btn', type: 'button', title: 'Save this slip as a code to share or load later, without placing it', onclick: () => {
          const slipId = Math.floor(100000 + Math.random() * 900000);
          toast(`Bet booked! Code: #${slipId}`, 'ok');
        } }, 'Book Bet'),
        h('button', { class: 'btn shamo-place-btn', id: 'place', type: 'button', title: 'Place this bet now using your demo credits', onclick: placeBet },
          h('span', { class: 'shamo-place-btn-text' }, 'Place Bet'),
          h('span', { class: 'shamo-place-btn-arrow', 'aria-hidden': 'true' }, '→')))
    );
    refreshSlip();
  }

  function adjustStake(delta) {
    const curr = parseInt(state.stake || '100', 10) || 100;
    const nextVal = Math.max(10, curr + delta);
    state.stake = String(nextVal);
    const inp = $('#stake');
    if (inp) inp.value = state.stake;
    state.slipKey = null;
    refreshSlip();
  }

  function renderMobileBottomBar() {
    let bar = $('#shamo-bottom-bar');
    if (!bar) {
      bar = h('div', { id: 'shamo-bottom-bar', class: 'shamo-bottom-bar' });
      document.body.appendChild(bar);
    }
    const n = state.slip.length;
    if (!n) {
      bar.style.display = 'none';
      const slipEl = $('#slip');
      if (slipEl) slipEl.classList.remove('open');
      return;
    }
    bar.style.display = 'flex';

    const rawStake = parseFloat(state.stake || '100');
    const stakeFormatted = Number.isFinite(rawStake) && rawStake > 0 ? `${rawStake.toFixed(2)} ETB` : '100.00 ETB';
    const toggleOpen = () => {
      const slipEl = $('#slip');
      if (!slipEl) return;
      if (typeof setDrawerOpen === 'function') setDrawerOpen(false);
      slipEl.classList.toggle('open');
    };

    bar.replaceChildren(
      h('div', { class: 'shamo-bar-stake-pill', onclick: toggleOpen },
        h('span', { class: 'shamo-bar-arrow' }, '↑'),
        h('strong', {}, stakeFormatted)),
      h('button', { class: 'shamo-bar-slip-btn', type: 'button', onclick: toggleOpen },
        h('span', { class: 'shamo-bar-slip-icon' }, '🧾'),
        h('span', {}, 'Bet Slip'),
        h('span', { class: 'shamo-bar-badge' }, String(n)))
    );
  }

  function refreshSlip() {
    const items = $('#slip-items');
    if (!items) return;
    const calc = slipCalc();
    items.replaceChildren(...state.slip.map((s) => h('div', { class: 'shamo-leg-card' + (s.changed ? ' changed' : '') + (s.off ? ' off' : '') },
      h('div', { class: 'shamo-leg-top' },
        h('strong', { class: 'shamo-leg-match' }, s.matchLabel),
        h('button', { class: 'shamo-leg-remove', type: 'button', 'aria-label': 'Remove selection', onclick: () => { toggleSelection({ id: s.selectionId }, s); renderSlip(); } }, '✕')),
      h('div', { class: 'shamo-leg-sub' }, s.marketLabel),
      h('div', { class: 'shamo-leg-bottom' },
        h('span', { class: 'shamo-leg-sel' }, `${s.marketLabel} → ${s.label}`),
        h('span', { class: 'shamo-leg-odds-badge' }, s.off ? 'Suspended' : BM.formatOdds(s.odds)))
    )));

    state.slip.forEach((s) => { s.isNew = false; });

    const oddsEl = $('#shamo-calc-odds');
    if (oddsEl) oddsEl.textContent = BM.formatOdds((calc.totalOdds || 1000) / 1000);

    const payoutEl = $('#shamo-payout-val');
    if (payoutEl) payoutEl.textContent = `${money(calc.ret)} ETB`;

    const errEl = $('#slip-err');
    if (errEl) errEl.textContent = calc.problems[0] || state.slipError || '';

    const btn = $('#place');
    if (btn) {
      btn.classList.toggle('busy', state.busy);
      btn.disabled = state.busy || (state.me ? !calc.valid : false);
    }
    renderMobileBottomBar();
  }

  async function placeBet() {
    if (!state.me) return openAuth('login');
    const calc = slipCalc();
    if (!calc.valid || state.busy) return;
    state.busy = true; state.slipError = ''; refreshSlip();
    state.slipKey = state.slipKey || crypto.randomUUID();
    try {
      const out = await api('/api/bets', { method: 'POST', body: {
        type: calc.mode, stakeCents: calc.stakeCents, selectionIds: state.slip.map((s) => s.selectionId),
        expectedOdds: Object.fromEntries(state.slip.map((s) => [String(s.selectionId), s.odds])), idempotencyKey: state.slipKey } });
      state.balance = out.balanceCents; renderAccount();
      state.slip = []; state.mode = 'single'; state.stake = ''; state.slipKey = null;
      syncOddsButtons(); renderSlip();
      confetti();
      toast(out.bets.length > 1 ? `${out.bets.length} demo bets placed` : 'Demo bet placed. Good luck!', 'ok');
    } catch (e) {
      if (e.code === 'ODDS_CHANGED' || e.code === 'SELECTION_UNAVAILABLE') {
        for (const d of e.details || []) {
          const it = state.slip.find((s) => s.selectionId === d.selectionId);
          if (!it) continue;
          if (d.odds !== undefined) { it.odds = Number(d.odds); it.changed = true; } else it.off = true;
        }
        state.slipKey = null;
        syncOddsButtons();
      }
      state.slipError = e.message;
      if (e.code === 'LOGIN_REQUIRED') { state.me = null; renderAccount(); }
    } finally { state.busy = false; renderSlip(); }
  }

  // ---------- account / auth ----------

  function betCheckerWidget() {
    const slipInput = h('input', {
      type: 'text',
      class: 'bet-checker-input',
      placeholder: 'Bet Slip ID',
      'aria-label': 'Bet Slip ID'
    });
    const statusBox = h('div', { class: 'bet-checker-result small', role: 'status' });
    const checkBtn = h('button', {
      type: 'button',
      class: 'btn bet-checker-btn block',
      onclick: async () => {
        const slipId = slipInput.value.trim();
        if (!slipId) {
          statusBox.textContent = 'Enter a Bet Slip ID to check status.';
          statusBox.className = 'bet-checker-result small neg';
          return;
        }
        statusBox.textContent = `Checking slip #${slipId}...`;
        statusBox.className = 'bet-checker-result small muted';
        try {
          const data = await api(`/api/bets/${encodeURIComponent(slipId)}`);
          const b = data.bet || data;
          statusBox.textContent = `Slip #${b.id || slipId}: ${(b.status || 'pending').toUpperCase()} · Stake ${money(b.stake_cents || 0)}`;
          statusBox.className = 'bet-checker-result small pos';
        } catch (err) {
          statusBox.textContent = `Slip #${slipId}: Not found or unavailable in demo lookup.`;
          statusBox.className = 'bet-checker-result small muted';
        }
      }
    }, 'CHECK');

    return h('section', { class: 'panel bet-checker-panel', 'aria-label': 'Bet Checker' },
      h('div', { class: 'bet-checker-head' },
        h('span', { class: 'bet-checker-title' }, 'Bet Checker')),
      h('div', { class: 'bet-checker-body' },
        h('div', { class: 'bet-checker-type-label small muted' }, 'Choose Type'),
        h('div', { class: 'bet-checker-radios' },
          h('label', { class: 'checker-radio' },
            h('input', { type: 'radio', name: 'checkerType', value: 'betshop' }),
            h('span', {}, 'Betshop')),
          h('label', { class: 'checker-radio' },
            h('input', { type: 'radio', name: 'checkerType', value: 'other', checked: true }),
            h('span', {}, 'Other'))),
        slipInput,
        checkBtn,
        statusBox));
  }

  function renderAccount() {
    const box = $('#account');
    if (!state.me) {
      box.replaceChildren(h('button', { class: 'btn', type: 'button', onclick: () => openAuth('login') }, 'Log in'), h('button', { class: 'btn primary', type: 'button', onclick: () => openAuth('register') }, 'Register'));
      return;
    }
    box.replaceChildren(
      h('a', { class: 'balance', href: '#/wallet', title: 'Demo balance' }, h('span', { class: 'bal' }, money(state.balance)), h('small', {}, state.config.currencyLabel)),
      h('a', { class: 'btn', href: '#/account' }, state.me.username));
    const el = $('.balance .bal');
    if (el && shownBalance !== null && shownBalance !== state.balance) {
      countUp(el, shownBalance / 100, state.balance / 100, 800, (v) => BM.formatCents(Math.round(v * 100)));
      el.parentElement.classList.add(state.balance > shownBalance ? 'bump-up' : 'bump-down');
      setTimeout(() => el.parentElement && el.parentElement.classList.remove('bump-up', 'bump-down'), 1200);
    }
    shownBalance = state.balance;
  }

  function passwordField(inputEl, labelText, id, extraProps) {
    inputEl.id = id;
    inputEl.type = 'password';
    if (extraProps) Object.assign(inputEl, extraProps);
    let visible = false;
    const eyeBtn = h('button', {
      class: 'pw-toggle',
      type: 'button',
      'aria-label': 'Show password',
      'aria-pressed': 'false',
      title: 'Show password',
      onclick: () => {
        visible = !visible;
        inputEl.type = visible ? 'text' : 'password';
        eyeBtn.setAttribute('aria-pressed', String(visible));
        eyeBtn.setAttribute('aria-label', visible ? 'Hide password' : 'Show password');
        eyeBtn.title = visible ? 'Hide password' : 'Show password';
        eyeBtn.textContent = visible ? '🙈' : '👁';
      }
    }, '👁');
    return h('div', { class: 'field' },
      h('label', { for: id }, labelText),
      h('div', { class: 'pw-wrap' }, inputEl, eyeBtn)
    );
  }

    function formatPhoneClient(raw) {
    if (typeof raw !== 'string') return '';
    let s = raw.trim().replace(/[\s().-]/g, '');
    if (!s) return '';
    if (s.startsWith('00')) s = '+' + s.slice(2);
    if (/^0[79]\d{8}$/.test(s)) return '+251' + s.slice(1);
    if (/^[79]\d{8}$/.test(s)) return '+251' + s;
    if (/^251[79]\d{8}$/.test(s)) return '+' + s;
    if (!s.startsWith('+') && /^\d{8,15}$/.test(s)) return '+' + s;
    return s;
  }

  function openAuth(mode) {
    const dlg = $('#auth-dialog');
    const reg_ = mode === 'register';
    const err = h('p', { class: 'shamo-auth-err error-text', role: 'alert' });
    const codeField = h('div', { class: 'shamo-field', hidden: true },
      h('label', { for: 'a-code' }, 'Authenticator Code'),
      h('input', { id: 'a-code', name: 'code', inputmode: 'numeric', maxlength: 6, placeholder: 'Enter 6-digit code', autocomplete: 'one-time-code' })
    );

    let affOpen = false;
    const affBody = h('div', { class: 'shamo-aff-body', hidden: true },
      h('input', { name: 'affiliate_code', placeholder: 'Enter promo / affiliate code', maxlength: 30 })
    );
    const affToggle = h('button', { class: 'shamo-aff-toggle', type: 'button', onclick: () => {
      affOpen = !affOpen;
      affBody.hidden = !affOpen;
      affToggle.classList.toggle('open', affOpen);
    } },
      h('span', { class: 'shamo-aff-icon' }, '🎟️'),
      h('span', {}, 'Have an affiliate code?'),
      h('span', { class: 'shamo-aff-arrow' }, '∨')
    );

    const form = h('form', { class: 'shamo-auth-card', novalidate: true, onsubmit: async (ev) => {
      ev.preventDefault();
      err.textContent = '';
      const f = new FormData(form);
      const rawPhone = String(f.get('phone') || '').trim();
      const normPhone = formatPhoneClient(rawPhone.startsWith('+') || rawPhone.startsWith('0') ? rawPhone : '+251' + rawPhone);
      const pass = String(f.get('password') || '');
      const userVal = String(f.get('username') || '').trim() || ('user_' + normPhone.replace(/\D/g, '').slice(-4));

      const body = reg_
        ? { phone: normPhone, username: userVal, password: pass }
        : { phone: normPhone, password: pass, code: f.get('code') || undefined };

      try {
        await api(reg_ ? '/api/auth/register' : '/api/auth/login', { method: 'POST', body });
        await loadMe(); dlg.close(); renderSlip(); route();
        toast(reg_ ? `Welcome! Customer ID ${state.me?.customer_code || ''} created.` : 'Logged in successfully.', 'ok');
      } catch (e) {
        err.textContent = e.message;
        if (e.code === 'TOTP_REQUIRED' && !reg_) { codeField.hidden = false; codeField.querySelector('input').focus(); }
      }
    } },
      h('button', { class: 'shamo-close-btn', type: 'button', 'aria-label': 'Close dialog', onclick: () => dlg.close() }, '✕'),
      h('div', { class: 'shamo-auth-nav' },
        h('button', { class: 'shamo-auth-tab ' + (!reg_ ? 'active login' : ''), type: 'button', onclick: () => openAuth('login') },
          h('span', { class: 'shamo-tab-icon' }, '👤'), 'Login'),
        h('button', { class: 'shamo-auth-tab ' + (reg_ ? 'active reg' : ''), type: 'button', onclick: () => openAuth('register') },
          h('span', { class: 'shamo-tab-icon' }, '📞'), 'Register')),
      h('div', { class: 'shamo-auth-body' },
        h('div', { class: 'shamo-field' },
          h('label', { for: 'a-phone' }, 'Phone Number'),
          h('div', { class: 'shamo-phone-group' },
            h('span', { class: 'shamo-code-badge' }, '+251'),
            h('input', { id: 'a-phone', name: 'phone', type: 'tel', inputmode: 'tel', placeholder: 'Enter phone number', autocomplete: 'tel', required: true }))),
        passwordField(
          h('input', { name: 'password', placeholder: reg_ ? 'Create password' : 'Enter password' }),
          'Password',
          'a-pass',
          { autocomplete: reg_ ? 'new-password' : 'current-password', required: true },
          reg_ ? null : h('a', { class: 'shamo-forgot-link', href: '#', onclick: (e) => { e.preventDefault(); toast('Contact customer support to reset your password.', 'ok'); } }, 'Forgot?')
        ),
        reg_ ? h('div', { class: 'shamo-aff-wrap' }, affToggle, affBody) : null,
        reg_ ? null : codeField,
        err,
        h('button', { class: 'btn shamo-submit-btn block', type: 'submit' }, reg_ ? 'REGISTER' : 'SIGN IN')
      )
    );

    dlg.replaceChildren(form);
    if (!dlg.open) dlg.showModal();
    const firstInput = form.querySelector('input');
    if (firstInput) firstInput.focus();
  }

  async function loadMe() {
    try {
      const r = await api('/api/auth/me');
      state.me = r.user; state.balance = r.balanceCents || 0;
    } catch (_) { state.me = null; }
    renderAccount();
  }

  // ---------- sidebar & right slide-out mobile drawer ----------
  let sideFilter = '';
  let drawerOpen = false;
  function setDrawerOpen(open) {
    drawerOpen = Boolean(open);
    const drawer = $('#mobile-drawer');
    const backdrop = $('#drawer-backdrop');
    const toggle = $('#menu-toggle');
    if (drawer) {
      drawer.classList.toggle('open', drawerOpen);
      drawer.setAttribute('aria-hidden', String(!drawerOpen));
    }
    if (backdrop) backdrop.hidden = !drawerOpen;
    if (toggle) toggle.setAttribute('aria-expanded', String(drawerOpen));
    document.body.classList.toggle('drawer-open', drawerOpen);
  }
  function buildSidebarNodes(targetSelector) {
    const q = sideFilter.trim().toLowerCase();
    const filteredLeagues = q
      ? state.leagues.filter((l) => l.name.toLowerCase().includes(q) || l.country.toLowerCase().includes(q))
      : state.leagues;
    const byCountry = new Map();
    for (const l of filteredLeagues) { if (!byCountry.has(l.country)) byCountry.set(l.country, []); byCountry.get(l.country).push(l); }
    const liveTotal = state.leagues.reduce((a, l) => a + l.live, 0);
    const allTotal = state.leagues.reduce((a, l) => a + l.matches, 0);
    const cur = location.hash || '#/';
    const link = (href, text, count, sub) => h('a', {
      class: 'side-link' + (cur === href ? ' active' : ''),
      href,
      onclick: () => setDrawerOpen(false)
    }, h('span', {}, text, sub ? h('span', { class: 'sub' }, sub) : null), count != null ? h('span', { class: 'count' }, count) : null);
    const filterInput = h('input', {
      class: 'b365-side-search',
      type: 'search',
      placeholder: 'Filter league or country...',
      'aria-label': 'Filter league or country',
      value: sideFilter,
      oninput: (e) => {
        sideFilter = e.target.value;
        const pos = e.target.selectionStart;
        renderSidebar();
        const nextInp = $(targetSelector + ' .b365-side-search');
        if (nextInp) { nextInp.focus(); try { nextInp.setSelectionRange(pos, pos); } catch (_) {} }
      }
    });
    return [
      filterInput,
      h('div', { class: 'side-title' }, 'Sports'),
      link('#/', 'Home', null),
      link('#/football', 'Football (Line)', allTotal),
      link('#/live', 'Live (In-Play)', liveTotal),
      link('#/bets', 'My Bets', null),
      link('#/wallet', 'Demo Wallet', null),
      h('div', { class: 'side-title' }, 'Top Competitions'),
      ...filteredLeagues.slice(0, 8).map((l) => link('#/league/' + l.id, l.name.replace(' (sample)', ''), l.matches, l.country)),
      h('div', { class: 'side-title' }, 'Countries & Leagues'),
      h('div', { class: 'countries-wrap' }, ...[...byCountry].map(([country, ls]) => h('details', { class: 'countries', open: Boolean(q) },
        h('summary', {}, h('span', {}, country), h('span', { class: 'count muted' }, ls.reduce((a, l) => a + l.matches, 0))),
        ...ls.map((l) => link('#/league/' + l.id, l.name.replace(' (sample)', ''), l.matches)))))
    ];
  }
  function renderSidebar() {
    const sb = $('#sidebar');
    if (sb) sb.replaceChildren(...buildSidebarNodes('#sidebar'));
    const md = $('#mobile-drawer');
    if (md) {
      const head = h('div', { class: 'drawer-head' },
        h('span', { class: 'drawer-title' }, 'Sports & Leagues'),
        h('button', { class: 'drawer-close', type: 'button', 'aria-label': 'Close menu', onclick: () => setDrawerOpen(false) }, '\u00d7')
      );
      md.replaceChildren(head, ...buildSidebarNodes('#mobile-drawer'));
    }
  }
  async function loadLeagues() {
    try { state.leagues = (await api('/api/football/leagues')).leagues; } catch (_) { state.leagues = []; }
    renderSidebar();
  }

  // ---------- match list components ----------
  function matchRow(m) {
    const by = Object.fromEntries((m.odds1x2 || []).map((o) => [o.outcome, o]));
    const ctx = (key, label) => ({ matchId: m.id, matchLabel: `${m.home.name} v ${m.away.name}`, marketKey: '1x2', line: 0, marketLabel: 'Match winner (1X2)', label });
    const scoreHome = h('span', { class: 'score' }, m.score.home ?? ''), scoreAway = h('span', { class: 'score' }, m.score.away ?? '');
    const row = h('div', { class: 'mrow' }, whenCell(m),
      h('a', { class: 'teams', href: '#/match/' + m.id }, h('div', { class: 'team' }, h('span', { class: 'tn' }, crest(m.home), m.home.name), scoreHome), h('div', { class: 'team' }, h('span', { class: 'tn' }, crest(m.away), m.away.name), scoreAway)),
      ...['1', 'X', '2'].map((k) => by[k] ? oddsBtn(by[k], ctx(k, k === '1' ? m.home.name : k === '2' ? m.away.name : 'Draw'), false) : emptyOdds()),
      h('a', { class: 'more', href: '#/match/' + m.id, 'aria-label': 'All markets' }, '+'));
    const prev = { h: m.score.home, a: m.score.away };
    reg(liveEls, m.id, (u) => {
      if (prev.h != null && (u.home_score !== prev.h || u.away_score !== prev.a)) { row.classList.add('goal'); setTimeout(() => row.classList.remove('goal'), 3500); }
      prev.h = u.home_score; prev.a = u.away_score;
      scoreHome.textContent = u.home_score ?? ''; scoreAway.textContent = u.away_score ?? '';
      const mn = row.querySelector('[data-minute]');
      if (mn) mn.textContent = u.minute != null ? u.minute + "'" : '';
      if (u.status !== 'live') row.classList.add('ended');
    });
    return row;
  }

  function leagueGroups(matches) {
    const groups = new Map();
    for (const m of matches) { if (!groups.has(m.league.id)) groups.set(m.league.id, { league: m.league, matches: [] }); groups.get(m.league.id).matches.push(m); }
    return [...groups.values()].map((g, gi) => withDelay(gi, h('section', { class: 'panel league-group' },
      h('div', { class: 'league-head' }, h('a', { class: 'lg-link', href: '#/league/' + g.league.id }, leagueBadge(g.league.name), h('strong', {}, g.league.name.replace(' (sample)', '')), h('span', { class: 'muted small' }, ' ' + g.league.country)),
        h('div', { class: 'odds-cols', 'aria-hidden': 'true' }, h('span', {}, '1'), h('span', {}, 'X'), h('span', {}, '2'))),
      ...g.matches.map(matchRow))));
  }

  function loadMoreList(container, fetcher, pageSize = 60) {
    let offset = 0;
    const btn = h('button', { class: 'btn', type: 'button' }, 'Show more');
    const stack = h('div', { style: null });
    stack.style.display = 'grid'; stack.style.gap = 'var(--space-3)';
    async function more() {
      btn.disabled = true;
      const list = await fetcher(offset, pageSize);
      offset += list.length;
      stack.append(...leagueGroups(list));
      btn.disabled = false;
      btn.hidden = list.length < pageSize;
      if (offset === 0) stack.append(h('div', { class: 'panel empty' }, 'No matches to show right now.'));
    }
    container.append(stack, btn);
    btn.addEventListener('click', () => more().catch((e) => toast(e.message, 'error')));
    return more();
  }

  const matchesUrl = (p) => '/api/football/matches?' + new URLSearchParams(p).toString();

  // ---------- views ----------
  function setMain(...nodes) { $('#main').replaceChildren(...nodes.filter(Boolean)); }
  function head(title, extra) { return h('div', { class: 'section-head' }, h('h1', {}, title), extra || null); }
  const sampleNotice = () => (state.meta.isSample ? h('div', { class: 'notice', role: 'note' }, 'Sample data: the teams are fictional and the odds and live scores are simulated for testing. They are not real matches.') : null);
  const needLogin = () => h('div', { class: 'panel empty' }, h('p', {}, 'Log in to see this page.'), h('button', { class: 'btn primary', type: 'button', onclick: () => openAuth('login') }, 'Log in'));

  function hero() {
    const live = state.meta.live ?? 0, up = state.meta.upcoming ?? 0;
    const stat = (v, l) => h('div', {}, h('b', { dataset: { to: v } }, '0'), h('span', { class: 'muted small' }, l));
    return h('section', { class: 'hero' }, h('i', { class: 'orb o1', 'aria-hidden': 'true' }), h('i', { class: 'orb o2', 'aria-hidden': 'true' }),
      h('div', { class: 'hero-copy' },
        h('span', { class: 'pill' }, h('i', { class: 'dot' }), `${live} live now`),
        h('h1', {}, 'Every match. ', h('span', { class: 'accent' }, 'Every market.')),
        h('p', {}, 'Live scores, in-play odds and a fast bet slip: first-half, corners, cards and more. Demo credits only, no real money.'),
        h('div', { class: 'hero-cta' }, h('a', { class: 'btn primary', href: '#/live' }, 'Watch live odds'), h('a', { class: 'btn', href: '#/football' }, 'Browse all football'))),
      h('div', { class: 'hero-side' }, h('img', { class: 'hero-logo', src: '/img/logo-full.png', alt: 'HabeshaBet', width: 250, height: 224 }),
        h('div', { class: 'hero-stats' }, stat(live, 'Live matches'), stat(up, 'Upcoming'), stat(state.leagues.length, 'Leagues'))));
  }

  async function viewHome(token) {
    try { state.meta = await api('/api/football/meta'); } catch (_) { /* keep old */ }
    const featured = h('div', { class: 'featured' });
    const featTitle = h('h2', {}, 'Top Events');
    const listBox = h('div', {});
    let status = 'all';
    const tabs = h('div', { class: 'tabs', role: 'group', 'aria-label': 'Match filter' });
    const renderTabs = () => tabs.replaceChildren(...[['all', 'All Matches'], ['live', 'Live'], ['upcoming', 'Upcoming']].map(([k, t]) => h('button', { class: 'tab', type: 'button', 'aria-pressed': String(status === k), onclick: () => { status = k; renderTabs(); fill(); } }, t)));
    const totalMatches = (state.meta.live ?? 0) + (state.meta.upcoming ?? 0);
    const subbar = h('div', { class: 'b365-subbar', role: 'navigation', 'aria-label': 'Match overview & quick filters' },
      h('div', { class: 'b365-subbar-left' },
        h('a', { class: 'b365-pill-btn active', href: '#/' }, `All Matches (${totalMatches})`),
        h('a', { class: 'b365-pill-btn', href: '#/live' }, `In-Play Live (${state.meta.live ?? 0})`),
        h('a', { class: 'b365-pill-btn', href: '#/football' }, `Upcoming Fixtures (${state.meta.upcoming ?? 0})`),
        h('a', { class: 'b365-pill-btn', href: '#/bets' }, 'My Bets')),
      h('div', { class: 'b365-subbar-right' },
        h('a', { class: 'b365-pill-btn', href: '#/wallet' }, 'Demo Wallet'),
        ...state.leagues.slice(0, 4).map((l) => h('a', { class: 'b365-pill-btn', href: '#/league/' + l.id }, l.name.replace(' (sample)', '')))));
    const fill = () => { oddsEls.clear(); liveEls.clear(); listBox.replaceChildren(); loadMoreList(listBox, async (off, lim) => (await api(matchesUrl({ status, limit: lim, offset: off }))).matches).catch((e) => listBox.append(h('p', { class: 'error-text' }, e.message))); };
    setMain(subbar, hero(), sampleNotice(),
      h('section', {}, h('div', { class: 'section-head' }, featTitle), featured),
      h('section', {}, h('div', { class: 'section-head' }, h('h2', {}, 'Match Odds (1X2)'), tabs), listBox));
    renderTabs();
    document.querySelectorAll('.hero-stats b').forEach((b) => countUp(b, 0, Number(b.dataset.to), 900, (v) => String(Math.round(v))));
    let f = (await api(matchesUrl({ featured: '1', limit: 6 }))).matches;
    if (f.length) featTitle.textContent = 'Top Events';
    else f = (await api(matchesUrl({ status: 'all', withOdds: '1', limit: 6 }))).matches;
    if (token !== renderToken) return;
    featured.replaceChildren(...(f.length ? f.map(featuredCard) : [h('p', { class: 'muted' }, 'No featured matches right now.')]));
    fill();
  }

  function featuredCard(m) {
    const by = Object.fromEntries((m.odds1x2 || []).map((o) => [o.outcome, o]));
    const homeName = m.home?.name || 'Home';
    const awayName = m.away?.name || 'Away';
    const leagueName = (m.league?.name || '').replace(' (sample)', '');
    const ctx = (label) => ({ matchId: m.id, matchLabel: `${homeName} v ${awayName}`, marketKey: '1x2', line: 0, marketLabel: 'Match winner (1X2)', label });
    const isLive = m.status === 'live';
    const scoreObj = m.score || {};
    const sh = h('span', { class: 'score' + (isLive ? ' live-score' : '') }, scoreObj.home ?? '');
    const sa = h('span', { class: 'score' + (isLive ? ' live-score' : '') }, scoreObj.away ?? '');
    reg(liveEls, m.id, (u) => { sh.textContent = u.home_score ?? ''; sa.textContent = u.away_score ?? ''; });
    const kickoffDate = m.kickoff ? new Date(m.kickoff) : null;
    const kickoffLabel = kickoffDate && !Number.isNaN(kickoffDate.getTime()) ? shortDateFmt.format(kickoffDate) : '';
    return h('article', { class: 'panel fcard' + (isLive ? ' is-live-fcard' : '') },
      h('div', { class: 'top' },
        h('span', { class: 'fcard-lg-name' }, leagueName),
        isLive
          ? h('span', { class: 'badge live fcard-live-badge' }, 'LIVE ' + (m.minute != null ? m.minute + "'" : ''))
          : h('time', { class: 'fcard-time muted small' }, kickoffLabel)),
      h('a', { class: 'teams fcard-teams', href: '#/match/' + m.id, 'aria-label': `${homeName} vs ${awayName}` },
        h('div', { class: 'team' }, h('span', { class: 'tn' }, crest(m.home || { name: homeName }), h('strong', { class: 'tname-txt' }, homeName)), sh),
        h('div', { class: 'team' }, h('span', { class: 'tn' }, crest(m.away || { name: awayName }), h('strong', { class: 'tname-txt' }, awayName)), sa)),
      h('div', { class: 'trio fcard-trio' }, ...['1', 'X', '2'].map((k) => by[k] ? oddsBtn(by[k], ctx(k === '1' ? homeName : k === '2' ? awayName : 'Draw'), true) : emptyOdds())));
  }

  async function viewList(token, title, params) {
    const box = h('div', {});
    setMain(head(title), sampleNotice(), box);
    await loadMoreList(box, async (off, lim) => (await api(matchesUrl({ ...params, limit: lim, offset: off }))).matches);
  }

  async function viewLeague(token, id) {
    const league = state.leagues.find((l) => String(l.id) === String(id));
    const box = h('div', {});
    setMain(head(league ? league.name.replace(' (sample)', '') : 'Competition', league ? h('span', { class: 'muted' }, league.country) : null), sampleNotice(), box);
    await loadMoreList(box, async (off, lim) => (await api(matchesUrl({ leagueId: id, limit: lim, offset: off }))).matches);
  }

  const CATS = [
    ['all', 'ALL', null],
    ['main', 'MAIN', ['1x2', 'double_chance', 'btts', 'dnb', 'correct_score']],
    ['totals', 'TOTALS', ['over_under', 'team_totals', 'ht_over_under', '2nd_half_totals']],
    ['combos', 'COMBOS', ['1x2_total', '1x2_btts', 'dc_btts', 'dc_total', 'ht_ft']],
    ['half', 'HALF', ['ht_1x2', 'ht_over_under', 'ht_btts', '2nd_half_1x2', 'ht_ft']],
    ['handicaps', 'HANDICAPS', ['handicap', 'asian_handicap', 'ht_handicap']],
  ];
  function marketBlocks(m, open) {
    if (!(open && (m.markets || []).length)) return [h('div', { class: 'panel empty' }, open ? 'No betting markets are available for this match right now.' : 'Betting is closed for this match.')];
    const avail = CATS.filter(([, , keys]) => !keys || m.markets.some((mk) => keys.includes(mk.key)));
    let cat = avail[0] ? avail[0][0] : 'all';
    const tabs = h('div', { class: 'tabs mtabs shamo-mtabs', role: 'group', 'aria-label': 'Market categories' });
    const holder = h('div', { class: 'markets shamo-accordion-wrap' });
    const draw = () => {
      oddsEls.clear();
      const currentCat = avail.find((a) => a[0] === cat) || avail[0];
      const keys = currentCat ? currentCat[2] : null;
      tabs.replaceChildren(...avail.map(([k, t]) => h('button', { class: 'tab shamo-tab', type: 'button', 'aria-pressed': String(cat === k), onclick: () => { cat = k; draw(); } }, t)));
      const filtered = m.markets.filter((mk) => !keys || keys.includes(mk.key));
      if (!filtered.length) {
        holder.replaceChildren(h('div', { class: 'panel empty small' }, 'No markets in this category.'));
        return;
      }
      holder.replaceChildren(...filtered.map((mk) => {
        const gridCols = mk.selections.length > 2 ? (mk.selections.length % 3 === 0 ? 'cols-3' : 'cols-2') : 'cols-2';
        return h('details', { class: 'panel market shamo-market-card', open: true },
          h('summary', { class: 'shamo-market-header' }, h('span', { class: 'shamo-market-title' }, mk.label.toUpperCase()), h('span', { class: 'shamo-accordion-icon' }, '^​')),
          h('div', { class: 'grid shamo-odds-grid ' + gridCols },
            ...mk.selections.map((s) => oddsBtn(s, { matchId: m.id, matchLabel: `${m.home.name} v ${m.away.name}`, marketKey: mk.key, line: mk.line, marketLabel: mk.label, label: s.label }, true))));
      }));
    };
    draw();
    return [tabs, holder];
  }

  async function viewMatch(token, id) {
    const { match: m } = await api('/api/football/matches/' + id);
    if (token !== renderToken) return;
    const sh = h('div', { class: 'big-score' }, m.status === 'scheduled' ? '' : (m.score.home ?? 0)), sa = h('div', { class: 'big-score' }, m.status === 'scheduled' ? '' : (m.score.away ?? 0));
    const statusEl = h('span', { class: 'badge' + (m.status === 'live' ? ' live' : '') });
    const setStatus = (s, minute) => { statusEl.className = 'badge' + (s === 'live' ? ' live' : ''); statusEl.textContent = s === 'live' ? `LIVE ${minute ?? ''}'` : s === 'finished' ? 'Full time' : s === 'cancelled' ? 'Cancelled' : 'Kick-off ' + fullFmt.format(new Date(m.kickoff)); };
    setStatus(m.status, m.minute);
    reg(liveEls, m.id, (u) => { sh.textContent = u.home_score ?? 0; sa.textContent = u.away_score ?? 0; setStatus(u.status, u.minute); });
    const open = m.status === 'live' || m.status === 'scheduled';
    setMain(
      h('p', {}, h('a', { href: '#/league/' + m.league.id }, '\u2190 ' + m.league.name.replace(' (sample)', '')), ' ', h('span', { class: 'muted' }, m.league.country)),
      sampleNotice(),
      h('section', { class: 'panel match-head' }, statusEl,
        h('div', { class: 'vs' }, h('div', { class: 'tname' }, crest(m.home, 'lg'), m.home.name), h('div', { class: 'score-mid' }, sh, m.status === 'scheduled' ? h('span', { class: 'muted' }, 'v') : h('span', { class: 'muted' }, '\u2013'), sa), h('div', { class: 'tname' }, crest(m.away, 'lg'), m.away.name))),
      ...marketBlocks(m, open));
  }

  async function viewUpcoming(token) {
    const box = h('div', {});
    setMain(head('Upcoming fixtures'), sampleNotice(), box);
    await loadMoreList(box, async (off, lim) => {
      const r = await api(matchesUrl({ status: 'scheduled', limit: lim, offset: off }));
      return r.matches || [];
    });
  }

  async function viewLeagues(token) {
    const list = state.leagues && state.leagues.length ? state.leagues : ((await api('/api/football/leagues')).leagues || []);
    if (token !== renderToken) return;
    const grid = h('div', { class: 'hb-leagues-grid' },
      ...list.map((lg) => {
        const cleanName = (lg.name || 'League').replace(' (sample)', '');
        const matchCnt = lg.match_count ?? lg.matches_count ?? '';
        return h('a', { class: 'panel hb-league-card', href: '#/league/' + lg.id },
          h('div', { class: 'hb-league-card-top' },
            h('span', { class: 'hb-league-country small muted' }, lg.country || 'International'),
            matchCnt !== '' ? h('span', { class: 'badge' }, `${matchCnt} matches`) : null),
          h('strong', { class: 'hb-league-title' }, cleanName),
          h('span', { class: 'small muted' }, 'View fixtures & odds →'));
      })
    );
    setMain(head('All leagues'), sampleNotice(), list.length ? grid : h('div', { class: 'panel empty' }, 'No leagues available right now.'));
  }

  function viewCasino(token) {
    if (token !== renderToken) return;
    const games = [
      { name: 'Habesha Crash', tag: 'Fast Rounds', desc: 'Multiplier climbs live—cash out demo credits before the curve drops.', href: '#/football', cta: 'Play Demo' },
      { name: 'Penalty Shootout', tag: 'Instant Win', desc: 'Pick target zones against the keeper for quick demo payouts.', href: '#/football', cta: 'Play Demo' },
      { name: 'Spin & Win Wheel', tag: 'Daily Bonus', desc: 'Spin for simulated bonus multipliers using your demo wallet.', href: '#/wallet', cta: 'Open Wallet' },
      { name: 'Dice & Hi-Lo', tag: 'Classic', desc: 'Predict higher or lower numbers with instant settlement in demo mode.', href: '#/football', cta: 'Play Demo' }
    ];
    const grid = h('div', { class: 'hb-casino-grid' },
      ...games.map((g) => h('article', { class: 'panel hb-casino-card' },
        h('div', { class: 'hb-casino-head' },
          h('span', { class: 'badge live' }, g.tag),
          h('span', { class: 'small muted' }, 'Demo Mode')),
        h('h3', { class: 'hb-casino-title' }, g.name),
        h('p', { class: 'muted small' }, g.desc),
        h('a', { class: 'btn primary', href: g.href }, g.cta)))
    );
    setMain(
      head('Casino & Instant Games', h('span', { class: 'muted small' }, 'Simulated demo games')),
      h('div', { class: 'notice' }, 'Demo credits only. Instant games here are simulated for testing with no real money.'),
      grid
    );
  }

  const BET_TABS = [['', 'All'], ['pending', 'Open'], ['won', 'Won'], ['lost', 'Lost'], ['void', 'Void']];
  async function viewBets(token) {
    if (!state.me) return setMain(head('My bets'), needLogin());
    let status = '';
    const box = h('div', { style: null });
    box.style.display = 'grid'; box.style.gap = 'var(--space-3)';
    const more = h('button', { class: 'btn', type: 'button' }, 'Show more');
    const tabs = h('div', { class: 'tabs hb-bets-tabs', role: 'group', 'aria-label': 'Filter bets by status' });
    const renderTabs = () => tabs.replaceChildren(...BET_TABS.map(([k, t]) =>
      h('button', { class: 'tab', type: 'button', 'aria-pressed': String(status === k), onclick: () => { if (status === k) return; status = k; renderTabs(); reset(); load().catch((e) => toast(e.message, 'error')); } }, t)));
    let before = null;
    const load = async () => {
      const { bets } = await api('/api/bets?limit=20' + (before ? '&before=' + before : '') + (status ? '&status=' + status : ''));
      if (token !== renderToken) return;
      for (const b of bets) box.append(betCard(b));
      if (bets.length) before = bets[bets.length - 1].id;
      more.hidden = bets.length < 20;
      if (!before && !box.children.length) {
        box.append(h('div', { class: 'panel empty' }, status ? `No ${BET_TABS.find((t) => t[0] === status)[1].toLowerCase()} bets yet.` : 'No bets yet. Pick some odds to place your first demo bet.'));
      }
    };
    const reset = () => { before = null; box.replaceChildren(); more.hidden = true; };
    more.addEventListener('click', () => load().catch((e) => toast(e.message, 'error')));
    renderTabs();
    setMain(head('My bets'), h('div', { class: 'notice' }, 'All bets use demo credits.'), tabs, box, more);
    await load();
  }
  function betCard(b) {
    const legCount = Array.isArray(b.legs) ? b.legs.length : 1;
    const betTypeLabel = b.type === 'accumulator' ? `${legCount}-Leg Accumulator` : 'Single';
    const returnLabel = b.status === 'pending'
      ? 'Potential Return'
      : b.status === 'won'
        ? 'Total Payout'
        : b.status === 'void'
          ? 'Stake Refunded'
          : 'Return';
    const returnValue = b.status === 'pending'
      ? money(b.potential_return_cents)
      : (b.status === 'won' || b.status === 'void')
        ? money(b.payout_cents)
        : money(0);
    const returnValClass = 'hb-bet-val ' + (b.status === 'won' ? 'pos' : b.status === 'lost' ? 'neg' : 'pending');
    const placedDate = b.placed_at ? new Date(b.placed_at) : null;
    const placedText = placedDate && !Number.isNaN(placedDate.getTime()) ? fullFmt.format(placedDate) : '';

    // Bets are shown together as a list of slip cards; each card opens on tap to reveal
    // the individual legs it's made of (single bets just show their one leg, expanded by default).
    let legsOpen = b.type !== 'accumulator';
    const legsList = h('ul', { class: 'hb-bet-legs', hidden: !legsOpen },
      ...(b.legs || []).map((l) => {
        const legRes = l.result || 'pending';
        return h('li', { class: 'hb-bet-leg leg-' + legRes },
          h('div', { class: 'hb-leg-top' },
            h('span', { class: 'hb-leg-pick' }, l.selection_label),
            h('span', { class: 'hb-leg-price' }, '@' + BM.formatOdds(l.odds))),
          h('div', { class: 'hb-leg-sub' },
            h('span', { class: 'hb-leg-fixture small' }, l.match_label),
            h('span', { class: 'hb-leg-market small muted' }, l.market_label),
            legRes !== 'pending'
              ? h('span', { class: 'badge hb-leg-badge ' + legRes }, legRes)
              : h('span', { class: 'hb-leg-state small muted' }, 'Open')));
      }));
    const toggleBtn = b.type === 'accumulator'
      ? h('button', { class: 'hb-bet-toggle', type: 'button', 'aria-expanded': String(legsOpen), onclick: (e) => {
          legsOpen = !legsOpen;
          legsList.hidden = !legsOpen;
          e.currentTarget.setAttribute('aria-expanded', String(legsOpen));
          e.currentTarget.querySelector('.hb-bet-toggle-arrow').textContent = legsOpen ? '\u2227' : '\u2228';
        } },
        h('span', {}, `${legCount} selections`),
        h('span', { class: 'hb-bet-toggle-arrow' }, legsOpen ? '\u2227' : '\u2228'))
      : null;

    return h('article', { class: 'panel hb-bet-card status-' + (b.status || 'pending') },
      h('header', { class: 'hb-bet-top' },
        h('div', { class: 'hb-bet-id-group' },
          h('span', { class: 'hb-bet-type' }, betTypeLabel),
          h('span', { class: 'hb-bet-num muted small' }, `#${b.id}`)),
        h('div', { class: 'hb-bet-right-head' },
          placedText ? h('time', { class: 'hb-bet-date muted small' }, placedText) : null,
          h('span', { class: 'badge hb-bet-status ' + (b.status || 'pending') }, b.status || 'pending'))),
      toggleBtn,
      legsList,
      h('footer', { class: 'hb-bet-summary' },
        h('div', { class: 'hb-bet-cell' },
          h('span', { class: 'hb-bet-lbl small muted' }, 'Stake'),
          h('strong', { class: 'hb-bet-val' }, money(b.stake_cents))),
        h('div', { class: 'hb-bet-cell' },
          h('span', { class: 'hb-bet-lbl small muted' }, 'Total Odds'),
          h('strong', { class: 'hb-bet-val odds' }, BM.formatOdds(b.total_odds))),
        h('div', { class: 'hb-bet-cell end' },
          h('span', { class: 'hb-bet-lbl small muted' }, returnLabel),
          h('strong', { class: returnValClass }, returnValue))));
  }

  const TYPE_LABEL = { demo_deposit: 'Demo deposit', demo_withdrawal: 'Demo withdrawal', bet_stake: 'Bet stake', bet_payout: 'Bet winnings', bet_refund: 'Stake returned' };
  async function viewWallet(token) {
    if (!state.me) return setMain(head('Wallet'), needLogin());
    const tbody = h('tbody', {});
    const balEl = h('strong', { style: null });
    balEl.style.fontSize = '1.8rem';
    const err = h('p', { class: 'error-text', role: 'alert' });
    const amount = h('input', { id: 'amt', inputmode: 'decimal', placeholder: '0.00', autocomplete: 'off' });
    const act = (kind) => async () => {
      err.textContent = '';
      const cents = BM.parseMoneyToCents(amount.value);
      if (!cents) { err.textContent = 'Enter an amount like 50.00'; return; }
      try {
        const r = await api('/api/wallet/' + kind, { method: 'POST', body: { amountCents: cents } });
        state.balance = r.balanceCents; renderAccount(); amount.value = '';
        toast(kind === 'deposit' ? 'Simulated deposit added.' : 'Simulated withdrawal done.', 'ok');
        await load(true);
      } catch (e) { err.textContent = e.message; }
    };
    let before = null;
    const more = h('button', { class: 'btn', type: 'button', hidden: true }, 'Show more');
    async function load(reset) {
      const r = await api('/api/wallet' + (!reset && before ? '?before=' + before : ''));
      if (token !== renderToken) return;
      if (reset) tbody.replaceChildren();
      balEl.textContent = money(r.balanceCents) + ' ' + state.config.currencyLabel;
      for (const e of r.entries) tbody.append(h('tr', {}, h('td', {}, fullFmt.format(new Date(e.created_at))), h('td', {}, TYPE_LABEL[e.type] || e.type), h('td', { class: 'num ' + (e.amount_cents > 0 ? 'pos' : 'neg') }, (e.amount_cents > 0 ? '+' : '-') + money(Math.abs(e.amount_cents))), h('td', { class: 'num' }, money(e.balance_after_cents)), h('td', { class: 'muted' }, e.memo)));
      if (r.entries.length) before = r.entries[r.entries.length - 1].id;
      more.hidden = r.entries.length < 50;
    }
    more.addEventListener('click', () => load(false).catch((e) => toast(e.message, 'error')));
    setMain(head('Wallet'), h('div', { class: 'notice' }, 'Simulation only. No real money moves in or out of this wallet.'),
      h('section', { class: 'panel card' }, h('div', { class: 'muted small' }, 'Demo balance'), balEl,
        h('div', { class: 'form-row', style: null }, h('div', { class: 'field' }, h('label', { for: 'amt' }, 'Amount'), amount), h('button', { class: 'btn primary', type: 'button', onclick: act('deposit') }, 'Add demo credits'), h('button', { class: 'btn withdraw-btn', type: 'button', onclick: act('withdraw') }, 'Withdraw demo credits')), err),
      h('section', { class: 'panel' }, h('div', { class: 'table-wrap' }, h('table', {}, h('thead', {}, h('tr', {}, h('th', {}, 'Time'), h('th', {}, 'Type'), h('th', { class: 'num' }, 'Amount'), h('th', { class: 'num' }, 'Balance'), h('th', {}, 'Note'))), tbody))), more);
    await load(true);
  }

  function twoFactorBox() {
    const box = h('section', { class: 'panel card' });
    const err = h('p', { class: 'error-text', role: 'alert' });
    const draw = (...kids) => box.replaceChildren(h('h2', {}, 'Two-factor login'), ...kids);
    const codeInput = () => h('input', { id: 'tf-code', inputmode: 'numeric', maxlength: 6, autocomplete: 'one-time-code', placeholder: '123456' });
    const refresh = async () => { await loadMe(); box.replaceWith(twoFactorBox()); };
    if (state.me.totp_enabled) {
      const pw = h('input', { autocomplete: 'current-password' }), code = codeInput();
      draw(h('p', {}, h('span', { class: 'badge won' }, 'ON'), ' A code from your authenticator app is needed every time you log in.'),
        h('div', { class: 'form-row' }, h('div', { class: 'field' }, h('label', { for: 'tf-pw' }, 'Password'), pw), h('div', { class: 'field' }, h('label', { for: 'tf-code' }, 'Current code'), code),
          h('button', { class: 'btn danger', type: 'button', onclick: async () => { err.textContent = ''; try { await api('/api/auth/2fa/disable', { method: 'POST', body: { password: pw.value, code: code.value.trim() } }); toast('Two-factor login switched off.'); await refresh(); } catch (e) { err.textContent = e.message; } } }, 'Turn off')), err);
    } else {
      draw(h('p', { class: 'muted small' }, 'Adds a second step at login using an authenticator app (Google Authenticator, Microsoft Authenticator, Authy...). Recommended for administrators.'),
        h('button', { class: 'btn primary', type: 'button', onclick: async () => {
          err.textContent = '';
          try {
            const s = await api('/api/auth/2fa/setup', { method: 'POST' });
            const code = codeInput();
            draw(h('ol', { class: 'steps' },
              h('li', {}, 'In your authenticator app choose "Add account" then "Enter a setup key".'),
              h('li', {}, 'Account: ', h('strong', {}, state.me.email), ' Key: ', h('code', { class: 'secret' }, s.secret), ' (time based)'),
              h('li', {}, 'On a phone you can also ', h('a', { href: s.otpauthUrl }, 'open the setup link'), '.'),
              h('li', {}, 'Type the 6-digit code the app shows:')),
              h('div', { class: 'form-row' }, h('div', { class: 'field' }, h('label', { for: 'tf-code' }, 'Code'), code),
                h('button', { class: 'btn primary', type: 'button', onclick: async () => { err.textContent = ''; try { await api('/api/auth/2fa/enable', { method: 'POST', body: { code: code.value.trim() } }); toast('Two-factor login is now on.', 'ok'); confetti(); await refresh(); } catch (e) { err.textContent = e.message; } } }, 'Turn on')), err);
          } catch (e) { err.textContent = e.message; }
        } }, 'Set up two-factor login'), err);
    }
    return box;
  }

  async function doLogout() {
    await api('/api/auth/logout', { method: 'POST' }).catch(() => {});
    state.me = null;
    state.balance = 0;
    renderAccount();
    renderSlip();
    location.hash = '#/';
    toast('Logged out.');
  }

  function menuRow({ icon, label, href, onclick, danger = false }) {
    return h('a', {
      class: 'hb-menu-row' + (danger ? ' danger' : ''),
      href: href || '#',
      onclick: onclick ? (e) => { e.preventDefault(); onclick(); } : null,
    },
      h('span', { class: 'hb-menu-icon' }, menuIcon(icon)),
      h('span', { class: 'hb-menu-label' }, label),
      danger ? null : h('span', { class: 'hb-menu-chevron', 'aria-hidden': 'true' }, '\u203A'));
  }

  function accountSubShell(title, ...content) {
    setMain(
      head(title, h('a', { class: 'hb-back-link', href: '#/account' }, '\u2039 Account')),
      h('section', { class: 'panel card' }, ...content));
  }

  function viewAccount(sub) {
    if (!state.me) {
      return setMain(
        head('Account'),
        h('section', { class: 'panel card hb-account-card' },
          h('p', {}, 'Sign in or register to view your account profile, customer ID, and demo balance.'),
          h('div', { class: 'form-row' },
            h('button', { class: 'btn primary', type: 'button', onclick: () => openAuth('login') }, 'Log in'),
            h('button', { class: 'btn', type: 'button', onclick: () => openAuth('register') }, 'Register')
          )
        )
      );
    }

    if (sub === 'promo') return accountSubShell('PromoCode',
      h('p', { class: 'muted' }, 'Promo codes aren\u2019t live on this demo sportsbook yet. When they are, you\u2019ll be able to redeem one here for bonus demo credits.'),
      h('div', { class: 'form-row' },
        h('input', { placeholder: 'Enter a code', disabled: true }),
        h('button', { class: 'btn', type: 'button', disabled: true }, 'Redeem')));

    if (sub === 'invite') return accountSubShell('Invite Friend',
      h('p', { class: 'muted' }, 'Share your customer ID with a friend so they can mention it when they sign up. Referral rewards aren\u2019t set up on this demo sportsbook yet.'),
      h('div', { class: 'hb-account-row' }, h('span', { class: 'muted' }, 'Your customer ID'), h('strong', {}, state.me.customer_code || '\u2014')));

    if (sub === 'password') return accountSubShell('Password Change', passwordChangeForm());

    if (sub === 'messages') return accountSubShell('Messages',
      h('div', { class: 'panel empty' }, 'You have no messages yet.'));

    if (sub === 'game-history') return accountSubShell('Game History',
      h('p', { class: 'muted' }, 'This demo sportsbook only offers sports betting right now, so there\u2019s no casino/game history to show.'));

    if (sub === 'support') return accountSubShell('Support',
      h('p', {}, 'Need help? Reach the support team:'),
      h('div', { class: 'hb-account-row' }, h('span', { class: 'muted' }, 'Email'), h('strong', {}, 'support@habeshabet.example')),
      h('p', { class: 'muted small' }, 'This is a demo sportsbook, so support contact details are placeholders.'));

    setMain(
      head('Account'),
      h('section', { class: 'panel card hb-account-card' },
        h('div', { class: 'hb-account-header' },
          h('strong', { class: 'hb-account-name' }, state.me.username || 'Player'),
          state.me.customer_code ? h('span', { class: 'badge' }, 'ID: ' + state.me.customer_code) : null
        ),
        h('div', { class: 'hb-account-rows' },
          h('div', { class: 'hb-account-row' }, h('span', { class: 'muted' }, 'Phone'), h('strong', {}, state.me.phone || 'Not set')),
          h('div', { class: 'hb-account-row' }, h('span', { class: 'muted' }, 'Demo Balance'), h('strong', {}, `${money(state.balance)} ${state.config.currencyLabel || 'ETB'}`)),
          h('div', { class: 'hb-account-row' }, h('span', { class: 'muted' }, 'Account Role'), h('strong', {}, state.me.role || 'member'))
        ),
        state.me.role === 'admin' ? h('div', { class: 'form-row' }, h('a', { class: 'btn', href: '/admin' }, 'Admin dashboard')) : null
      ),
      h('nav', { class: 'hb-menu-list' },
        menuRow({ icon: 'promo', label: 'PromoCode', href: '#/account/promo' }),
        menuRow({ icon: 'invite', label: 'Invite Friend', href: '#/account/invite' }),
        menuRow({ icon: 'password', label: 'Password Change', href: '#/account/password' }),
        menuRow({ icon: 'messages', label: 'Messages', href: '#/account/messages' }),
        menuRow({ icon: 'transactions', label: 'Transactions History', href: '#/wallet' }),
        menuRow({ icon: 'sport', label: 'Sport Bet History', href: '#/bets' }),
        menuRow({ icon: 'game', label: 'Game History', href: '#/account/game-history' }),
        menuRow({ icon: 'support', label: 'Support', href: '#/account/support' })),
      menuRow({ icon: 'logout', label: 'Logout', danger: true, onclick: doLogout }),
      twoFactorBox()
    );
  }

  function passwordChangeForm() {
    const current = h('input', { id: 'pc-current', type: 'password', autocomplete: 'current-password', required: true });
    const next = h('input', { id: 'pc-new', type: 'password', autocomplete: 'new-password', minlength: 10, required: true });
    const confirm = h('input', { id: 'pc-confirm', type: 'password', autocomplete: 'new-password', minlength: 10, required: true });
    const err = h('p', { class: 'error-text', role: 'alert' });
    const form = h('form', { class: 'form-grid' },
      h('div', { class: 'field' }, h('label', { for: 'pc-current' }, 'Current password'), current),
      h('div', { class: 'field' }, h('label', { for: 'pc-new' }, 'New password'), next),
      h('div', { class: 'field' }, h('label', { for: 'pc-confirm' }, 'Confirm new password'), confirm),
      err,
      h('div', { class: 'form-row' }, h('button', { class: 'btn primary', type: 'submit' }, 'Change password')));
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      err.textContent = '';
      if (next.value !== confirm.value) { err.textContent = 'New passwords don\u2019t match.'; return; }
      try {
        await api('/api/auth/change-password', { method: 'POST', body: { currentPassword: current.value, newPassword: next.value } });
        toast('Password changed.', 'ok');
        location.hash = '#/account';
      } catch (e2) {
        err.textContent = e2.message || 'Could not change password.';
      }
    });
    return form;
  }

  // ---------- router ----------
  async function route() {
    const token = ++renderToken;
    oddsEls.clear(); liveEls.clear();
    const [path, qs] = (location.hash.slice(1) || '/').split('?');
    const parts = path.split('/').filter(Boolean);
    document.querySelectorAll('[data-nav]').forEach((a) => a.classList.toggle('active', a.dataset.nav === (parts[0] || 'home') || (a.dataset.nav === 'football' && ['league', 'match', 'search'].includes(parts[0]))));
    renderSidebar();
    setMain(skeleton());
    try {
      const v = parts[0] || 'home';
      if (v === 'home') await viewHome(token);
      else if (v === 'live') await viewList(token, 'Live now', { status: 'live' });
      else if (v === 'football') await viewList(token, 'All football', { status: 'all' });
      else if (v === 'upcoming') await viewUpcoming(token);
      else if (v === 'leagues') await viewLeagues(token);
      else if (v === 'casino') viewCasino(token);
      else if (v === 'league') await viewLeague(token, parts[1]);
      else if (v === 'match') await viewMatch(token, parts[1]);
      else if (v === 'search') { const q = decodeURIComponent(parts[1] || ''); await viewList(token, `Results for "${q}"`, { status: 'all', q }); }
      else if (v === 'bets') await viewBets(token);
      else if (v === 'wallet') await viewWallet(token);
      else if (v === 'account') viewAccount(parts[1]);
      else if (v === 'login') { location.replace('#/'); openAuth('login'); }
      else setMain(head('Page not found'), h('a', { class: 'btn', href: '#/' }, 'Go to the homepage'));
    } catch (e) {
      if (token === renderToken) setMain(h('div', { class: 'panel empty' }, h('p', {}, e.code === 'NOT_FOUND' ? 'That page was not found.' : e.message), h('a', { class: 'btn', href: '#/' }, 'Go to the homepage')));
    }
    if (token === renderToken) { window.scrollTo(0, 0); $('#slip').classList.remove('open'); }
  }

  // ---------- live updates (WebSocket) ----------
  let wsDelay = 1000;
  let hadDisconnect = false;
  function connectWs() {
    const ws = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws');
    ws.onopen = () => {
      wsDelay = 1000;
      if (hadDisconnect) {
        hadDisconnect = false;
        loadLeagues();
        route();
      }
    };
    ws.onmessage = (ev) => {
      let msg; try { msg = JSON.parse(ev.data); } catch (_) { return; }
      if (msg.type === 'match') { const set = liveEls.get(msg.matchId); if (set) for (const fn of set) fn(msg); }
      else if (msg.type === 'odds') {
        let slipChanged = false;
        for (const c of msg.changes) {
          const set = oddsEls.get(c.id);
          if (set) for (const b of set) patchOdds(b, c);
          const it = state.slip.find((s) => s.selectionId === c.id);
          if (it) {
            if (!c.active) it.off = true; else { if (it.odds !== c.odds) it.changed = true; it.odds = c.odds; it.off = false; }
            slipChanged = true;
          }
        }
        if (slipChanged) refreshSlip();
      }
    };
    ws.onclose = () => { hadDisconnect = true; setTimeout(connectWs, wsDelay); wsDelay = Math.min(30000, wsDelay * 2); };
    ws.onerror = () => ws.close();
  }

  // ---------- start ----------
  async function init() {
    $('#search-form').addEventListener('submit', (e) => { e.preventDefault(); const q = $('#search-input').value.trim(); if (q) location.hash = '#/search/' + esc(q); });
    $('#slip-toggle').addEventListener('click', () => { setDrawerOpen(false); $('#slip').classList.toggle('open'); });
    const mSlipBtn = $('#m-nav-slip');
    if (mSlipBtn) mSlipBtn.addEventListener('click', () => {
      setDrawerOpen(false);
      $('#slip').classList.toggle('open');
    });
    const mCheckBtn = $('#m-nav-check');
    if (mCheckBtn) mCheckBtn.addEventListener('click', () => {
      setDrawerOpen(false);
      const slipEl = $('#slip');
      if (!slipEl.classList.contains('open')) slipEl.classList.add('open');
      setTimeout(() => {
        const checkerInput = slipEl.querySelector('.bet-checker-input');
        if (checkerInput) {
          checkerInput.scrollIntoView({ behavior: 'smooth', block: 'center' });
          checkerInput.focus();
        }
      }, 120);
    });
    const syncBottomNav = () => {
      const hsh = location.hash || '#/';
      document.querySelectorAll('#mobile-bottom-nav .m-nav-item[data-bnav]').forEach((el) => {
        const k = el.dataset.bnav;
        let active = false;
        if (k === 'home') active = (hsh === '#/' || hsh === '');
        else if (k === 'sports') active = hsh.startsWith('#/football') || hsh.startsWith('#/upcoming') || hsh.startsWith('#/league');
        else if (k === 'live') active = hsh.startsWith('#/live');
        else if (k === 'bets') active = hsh.startsWith('#/bets');
        else if (k === 'casino' || k === 'account') {
          el.dataset.bnav = 'account';
          if (el.getAttribute('href') === '#/casino') el.setAttribute('href', '#/account');
          const labelEl = el.querySelector('.m-nav-label, span:last-child');
          if (labelEl && /casino/i.test(labelEl.textContent || '')) labelEl.textContent = 'Account';
          const svgEl = el.querySelector('svg.m-nav-svg');
          if (svgEl) {
            svgEl.setAttribute('viewBox', '0 0 24 24');
            svgEl.innerHTML = '<circle cx="12" cy="8" r="4"></circle><path d="M4 20c0-3.5 3.6-6 8-6s8 2.5 8 6"></path>';
          }
          active = hsh.startsWith('#/account') || hsh.startsWith('#/wallet');
        }
        el.classList.toggle('active', active);
      });
    };
    window.addEventListener('hashchange', syncBottomNav);
    syncBottomNav();
    const menuToggle = $('#menu-toggle');
    if (menuToggle) menuToggle.addEventListener('click', () => { $('#slip').classList.remove('open'); setDrawerOpen(!drawerOpen); });
    const backdrop = $('#drawer-backdrop');
    if (backdrop) backdrop.addEventListener('click', () => setDrawerOpen(false));
    window.addEventListener('keydown', (e) => { if (e.key === 'Escape' && drawerOpen) setDrawerOpen(false); });
    window.addEventListener('hashchange', route);
    window.addEventListener('scroll', () => $('.topbar').classList.toggle('scrolled', window.scrollY > 4), { passive: true });
    try { state.config = { ...state.config, ...(await api('/api/config')) }; document.title = state.config.siteName + ' | Football'; } catch (_) { /* keep defaults */ }
    try { state.meta = await api('/api/football/meta'); } catch (_) { state.meta = {}; }
    await Promise.all([loadMe(), loadLeagues()]);
    renderSlip();
    connectWs();
    route();
  }
  init();
})();
