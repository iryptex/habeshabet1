(() => {
  'use strict';
  const BM = window.BetMath;
  const $ = (s) => document.querySelector(s);
  const money = (c) => BM.formatCents(c);
  const dt = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  const when = (v) => (v ? dt.format(new Date(v)) : '');

  function h(tag, props, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(props || {})) {
      if (v == null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else if (k === 'checked' || k === 'value' || k === 'disabled') el[k] = v;
      else el.setAttribute(k, v === true ? '' : v);
    }
    for (const kid of kids.flat(Infinity)) { if (kid == null || kid === false) continue; el.append(typeof kid === 'object' ? kid : String(kid)); }
    return el;
  }
  const cookie = (n) => (document.cookie.split('; ').find((c) => c.startsWith(n + '=')) || '').split('=')[1];
  function toast(msg, kind = '') { const t = h('div', { class: 'toast ' + kind }, msg); $('#toasts').append(t); setTimeout(() => t.remove(), 4000); }

  async function api(path, { method = 'GET', body } = {}) {
    const opts = { method, credentials: 'same-origin', headers: { Accept: 'application/json' } };
    if (method !== 'GET') { opts.headers['Content-Type'] = 'application/json'; opts.headers['X-CSRF-Token'] = cookie('hb_csrf') || ''; opts.body = JSON.stringify(body || {}); }
    const res = await fetch(path, opts);
    const data = await res.json().catch(() => ({}));
    if (res.status === 403 && data.error && data.error.code === 'TWO_FACTOR_REQUIRED') { location.href = '/#/account'; throw new Error(data.error.message); }
    if (res.status === 401 || res.status === 403) { location.href = '/'; throw new Error('Not allowed'); }
    if (!res.ok) throw new Error((data.error && data.error.message) || 'Request failed');
    return data;
  }
  const act = async (fn, okMsg) => { try { await fn(); if (okMsg) toast(okMsg, 'ok'); await show(current); } catch (e) { toast(e.message, 'error'); } };

  function table(cols, rows, empty = 'Nothing here yet.') {
    if (!rows.length) return h('div', { class: 'panel empty' }, empty);
    return h('div', { class: 'panel table-wrap' }, h('table', {}, h('thead', {}, h('tr', {}, cols.map((c) => h('th', { class: c.num ? 'num' : '' }, c.title)))),
      h('tbody', {}, rows.map((r) => h('tr', {}, cols.map((c) => h('td', { class: c.num ? 'num' : '' }, c.render ? c.render(r) : r[c.key])))))));
  }
  const stat = (label, value, bad) => h('div', { class: 'panel stat' + (bad ? ' bad' : '') }, h('div', { class: 'muted small' }, label), h('div', { class: 'v' }, value));

  const TABS = {
    async Overview() {
      const s = await api('/api/admin/stats');
      return [
        h('div', { class: 'stats' },
          stat('Registered users', s.users.total), stat('Suspended users', s.users.suspended),
          stat('Bets placed', s.bets.total), stat('Pending bets', s.bets.pending),
          stat('Total staked (demo)', money(s.bets.staked)), stat('Total paid out (demo)', money(s.bets.paid_out)),
          stat('Result for the house (demo)', money(s.houseResultCents)), stat('Credits in wallets (demo)', money(s.demoCreditsInWallets)),
          stat('Matches live / upcoming', `${s.matches.live} / ${s.matches.scheduled}`),
          s.api ? stat('API requests today', `${s.api.used} / ${s.api.budget}`, s.api.used >= s.api.budget * 0.9) : null,
          stat('Errors, last 24 hours', s.errorsLast24h, s.errorsLast24h > 0),
          stat('Ledger mismatches (must be 0)', s.ledgerMismatches, s.ledgerMismatches > 0)),
        s.sampleMatchesVisible > 0 ? h('div', { class: 'notice' }, `${s.sampleMatchesVisible} sample matches are visible to customers. They are fictional with simulated odds.`) : null,
        h('div', { class: 'panel card small muted' }, `Data provider: ${s.sync.provider}. Last fixtures sync: ${s.sync.lastFixtures || 'n/a'}. Last live sync: ${s.sync.lastLive || 'n/a'}. Last sync error: ${s.sync.lastError || 'none'}.`),
      ];
    },
    async Users() {
      const { users } = await api('/api/admin/users');
      const sel = (u, field, opts) => h('select', { 'aria-label': field + ' for ' + u.username, onchange: (e) => act(() => api('/api/admin/users/' + u.id, { method: 'PATCH', body: { [field]: e.target.value } }), 'User updated') },
        opts.map((o) => { const op = h('option', { value: o }, o); if (u[field] === o) op.selected = true; return op; }));
      return [table([
        { title: 'ID', key: 'id' }, { title: 'Customer ID', key: 'customer_code' }, { title: 'Username', key: 'username' }, { title: 'Phone', key: 'phone' },
        { title: 'Role', render: (u) => sel(u, 'role', ['user', 'admin']) }, { title: 'Status', render: (u) => sel(u, 'status', ['active', 'suspended']) },
        { title: 'Balance', num: true, render: (u) => money(u.balance_cents || 0) }, { title: 'Bets', num: true, key: 'bets' },
        { title: 'Joined', render: (u) => when(u.created_at) }, { title: 'Last login', render: (u) => when(u.last_login_at) }], users),
        h('p', { class: 'muted small' }, 'You cannot change your own role or status. Suspending a user logs them out immediately.')];
    },
    async Bets() {
      const { bets } = await api('/api/admin/bets');
      return [table([{ title: 'ID', key: 'id' }, { title: 'Placed', render: (b) => when(b.placed_at) }, { title: 'User', key: 'username' }, { title: 'Type', key: 'type' },
        { title: 'Selections', render: (b) => h('span', { title: b.legs }, (b.legs || '').slice(0, 80) + ((b.legs || '').length > 80 ? '...' : '')) },
        { title: 'Stake', num: true, render: (b) => money(b.stake_cents) }, { title: 'Odds', num: true, render: (b) => BM.formatOdds(b.total_odds) },
        { title: 'Potential', num: true, render: (b) => money(b.potential_return_cents) }, { title: 'Paid', num: true, render: (b) => (b.payout_cents == null ? '' : money(b.payout_cents)) },
        { title: 'Status', key: 'status' }], bets, 'No bets have been placed yet.')];
    },
    async Transactions() {
      const { transactions } = await api('/api/admin/transactions');
      return [h('div', { class: 'notice' }, 'Every row is a simulated demo-credit movement. The ledger cannot be edited or deleted.'),
        table([{ title: 'ID', key: 'id' }, { title: 'Time', render: (t) => when(t.created_at) }, { title: 'User', key: 'username' }, { title: 'Type', key: 'type' },
          { title: 'Amount', num: true, render: (t) => (t.amount_cents > 0 ? '+' : '-') + money(Math.abs(t.amount_cents)) }, { title: 'Balance after', num: true, render: (t) => money(t.balance_after_cents) },
          { title: 'Bet', render: (t) => (t.bet_id ? '#' + t.bet_id : '') }, { title: 'Note', key: 'memo' }], transactions)];
    },
    async Matches() {
      const q = h('input', { type: 'search', placeholder: 'Search team or league', 'aria-label': 'Search matches' });
      const status = h('select', { 'aria-label': 'Status' }, ['', 'live', 'scheduled', 'finished', 'cancelled'].map((s) => h('option', { value: s }, s || 'any status')));
      const box = h('div', {});
      const load = async () => {
        const p = new URLSearchParams(); if (q.value.trim()) p.set('q', q.value.trim()); if (status.value) p.set('status', status.value);
        const { matches } = await api('/api/admin/matches?' + p);
        box.replaceChildren(table([
          { title: 'ID', key: 'id' }, { title: 'Kick-off', render: (m) => when(m.kickoff) }, { title: 'Match', render: (m) => `${m.home_name} v ${m.away_name}` }, { title: 'League', key: 'league' },
          { title: 'Source', key: 'source' }, { title: 'Status', render: (m) => m.status + (m.status === 'live' ? ` ${m.minute || ''}'` : '') }, { title: 'Score', render: (m) => (m.home_score == null ? '' : `${m.home_score}-${m.away_score}`) },
          { title: 'Shown', render: (m) => h('input', { type: 'checkbox', checked: m.enabled, 'aria-label': 'Show match ' + m.id, onchange: (e) => patchMatch(m.id, { enabled: e.target.checked }) }) },
          { title: 'Featured', render: (m) => h('input', { type: 'checkbox', checked: m.featured, 'aria-label': 'Feature match ' + m.id, onchange: (e) => patchMatch(m.id, { featured: e.target.checked }) }) },
          { title: 'Simulate result', render: (m) => (m.settled ? 'settled' : settleForm(m)) }], matches));
      };
      const patchMatch = async (id, body) => { try { await api('/api/admin/matches/' + id, { method: 'PATCH', body }); toast('Saved', 'ok'); } catch (e) { toast(e.message, 'error'); } };
      const settleForm = (m) => {
        const num = (ph, v, label) => h('input', { type: 'number', min: 0, max: 60, value: v ?? '', placeholder: ph, title: label, 'aria-label': label });
        const a = num('H', m.home_score ?? 0, 'Home goals'), b = num('A', m.away_score ?? 0, 'Away goals');
        const ht1 = num('HT H', '', 'Half-time home goals (optional)'), ht2 = num('HT A', '', 'Half-time away goals (optional)');
        const cor = num('Corners', '', 'Total corners (optional)'), car = num('Cards', '', 'Total cards (optional)');
        const opt = (el) => (el.value === '' ? undefined : Number(el.value));
        return h('span', { class: 'inline' }, a, '-', b, ht1, ht2, cor, car,
          h('button', { class: 'btn', type: 'button', onclick: async () => { if (!confirm(`Finish ${m.home_name} v ${m.away_name} ${a.value}-${b.value} and settle all demo bets?`)) return; try { const r = await api(`/api/admin/matches/${m.id}/settle`, { method: 'POST', body: { homeScore: Number(a.value), awayScore: Number(b.value), htHome: opt(ht1), htAway: opt(ht2), corners: opt(cor), cards: opt(car) } }); toast(r.alreadySettled ? 'Already settled' : `Settled ${r.bets} bet(s)`, 'ok'); await load(); } catch (e) { toast(e.message, 'error'); } } }, 'Settle'),
          h('button', { class: 'btn danger', type: 'button', onclick: async () => { if (!confirm('Cancel this match and refund all demo stakes?')) return; try { const r = await api(`/api/admin/matches/${m.id}/cancel`, { method: 'POST' }); toast(`Refunded ${r.bets} bet(s)`, 'ok'); await load(); } catch (e) { toast(e.message, 'error'); } } }, 'Cancel'));
      };
      q.addEventListener('change', load); status.addEventListener('change', load);
      await load();
      return [h('div', { class: 'form-row' }, h('div', { class: 'field' }, h('label', {}, 'Search'), q), h('div', { class: 'field' }, h('label', {}, 'Status'), status)), box];
    },
    async Leagues() {
      const { leagues } = await api('/api/admin/leagues');
      return [table([{ title: 'ID', key: 'id' }, { title: 'League', key: 'name' }, { title: 'Country', key: 'country' }, { title: 'Source', key: 'source' }, { title: 'Matches', num: true, key: 'matches' },
        { title: 'Shown', render: (l) => h('input', { type: 'checkbox', checked: l.enabled, 'aria-label': 'Show ' + l.name, onchange: (e) => act(() => api('/api/admin/leagues/' + l.id, { method: 'PATCH', body: { enabled: e.target.checked } }), 'Saved') }) },
        { title: 'Order', render: (l) => h('input', { type: 'number', min: 0, max: 10000, value: l.sort_order, 'aria-label': 'Order for ' + l.name, onchange: (e) => act(() => api('/api/admin/leagues/' + l.id, { method: 'PATCH', body: { sort_order: Number(e.target.value) } }), 'Saved') }) }], leagues),
        h('p', { class: 'muted small' }, 'Lower order numbers appear first in the sidebar. Hidden leagues disappear from the website and cannot be bet on.')];
    },
    async Markets() {
      const { markets } = await api('/api/admin/markets');
      return [table([{ title: 'Market', key: 'label' }, { title: 'Key', key: 'market_key' },
        { title: 'Shown to customers', render: (m) => h('input', { type: 'checkbox', checked: m.enabled, 'aria-label': 'Show ' + m.label, onchange: (e) => act(() => api('/api/admin/markets/' + m.market_key, { method: 'PATCH', body: { enabled: e.target.checked } }), 'Saved') }) }], markets),
        h('p', { class: 'muted small' }, 'A market only appears if the data source actually supplies odds for it. Turning one off hides it and blocks new bets on it.')];
    },
    async Settings() {
      const { settings } = await api('/api/admin/settings');
      const fields = [
        ['siteName', 'Site name', 'text'],
        ['welcomeCreditsCents', 'Welcome credits for new accounts', 'money'], ['minStakeCents', 'Minimum stake', 'money'], ['maxStakeCents', 'Maximum stake', 'money'],
        ['maxPayoutCents', 'Maximum potential return per bet', 'money'], ['maxDemoDepositCents', 'Largest simulated deposit', 'money'],
        ['maxTotalOddsMilli', 'Maximum total odds', 'odds'], ['maxLegs', 'Maximum selections per slip', 'int'],
      ];
      const inputs = {};
      const form = h('form', { onsubmit: async (e) => {
        e.preventDefault();
        const body = {};
        for (const [k, , type] of fields) {
          const v = inputs[k].value.trim();
          if (type === 'text') body[k] = v;
          else if (type === 'money') { const c = BM.parseMoneyToCents(v); if (c == null) return toast('Invalid amount for ' + k, 'error'); body[k] = c; }
          else if (type === 'odds') body[k] = Math.round(Number(v) * 1000);
          else body[k] = Number(v);
        }
        try { await api('/api/admin/settings', { method: 'PUT', body }); toast('Settings saved', 'ok'); } catch (er) { toast(er.message, 'error'); }
      } },
        h('div', { class: 'settings-grid' }, fields.map(([k, label, type]) => {
          const val = type === 'money' ? (settings[k] / 100).toFixed(2) : type === 'odds' ? (settings[k] / 1000).toString() : settings[k];
          inputs[k] = h('input', { id: 's-' + k, value: String(val), autocomplete: 'off' });
          return h('div', { class: 'field' }, h('label', { for: 's-' + k }, label), inputs[k]);
        })),
        h('button', { class: 'btn primary', type: 'submit' }, 'Save settings'));
      return [h('section', { class: 'panel card' }, form)];
    },
    async Errors() {
      const { errors } = await api('/api/admin/errors');
      return [table([{ title: 'ID', key: 'id' }, { title: 'Time', render: (e) => when(e.created_at) }, { title: 'Source', key: 'source' }, { title: 'Path', key: 'path' }, { title: 'Message', key: 'message' }], errors, 'No errors logged.')];
    },
    async Audit() {
      const { audit } = await api('/api/admin/audit');
      return [table([{ title: 'Time', render: (a) => when(a.created_at) }, { title: 'Admin', key: 'admin' }, { title: 'Action', key: 'action' }, { title: 'Target', key: 'target' }, { title: 'Details', render: (a) => (a.details ? JSON.stringify(a.details) : '') }], audit, 'No admin actions recorded yet.')];
    },
  };

  let current = 'Overview';
  async function show(name) {
    current = name;
    $('#tabs').replaceChildren(...Object.keys(TABS).map((t) => h('button', { type: 'button', 'aria-current': t === name ? 'page' : null, onclick: () => show(t) }, t)));
    const panel = $('#panel');
    panel.replaceChildren(h('div', { class: 'panel empty' }, 'Loading...'));
    try { panel.replaceChildren(h('h1', {}, name), ...(await TABS[name]()).filter(Boolean)); } catch (e) { panel.replaceChildren(h('div', { class: 'panel empty' }, e.message)); }
  }

  api('/api/auth/me').then((r) => { $('#who').textContent = r.user ? 'Signed in as ' + r.user.username : ''; });
  show('Overview');
})();
