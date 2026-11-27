# HabeshaBet

Football sportsbook website that runs on **demo credits only**. No real money, deposits or withdrawals.
Node.js + Express + PostgreSQL + WebSockets, with a plain HTML/CSS/JS front end and an admin dashboard.

## 1. Install the tools (once)
- **Node.js 20 or newer** (nodejs.org, LTS). Check: `node -v`
- **PostgreSQL 14+**. Easiest on Windows: **Docker Desktop** (docker.com), then use the included `docker-compose.yml`.
  Alternative: the normal PostgreSQL Windows installer, then create a database and user matching `DATABASE_URL` in `.env`.

## 2. Install the project
Open the folder in VS Code, open a terminal (PowerShell), then:

```powershell
npm.cmd install
Copy-Item .env.example .env
```
Open `.env` and set `ADMIN_EMAIL` and a strong `ADMIN_PASSWORD` (10+ characters). `.env` is private and is ignored by git.

## 3. Start the database (Docker route)
```powershell
docker compose up -d
```

## 4. Create the tables and the admin account
```powershell
npm.cmd run db:setup
```
After updating to a newer version, run `npm.cmd run db:migrate` to add new tables/markets.

## 5. Run
```powershell
npm.cmd run dev
```
Open http://localhost:3000. Register a user (you get 1,000.00 demo credits). Log in with your admin email/password and open http://localhost:3000/admin (also linked on the Account page).

In the default **sample mode** the site generates ~200 fixtures with **fictional teams and simulated odds**, and simulates live play (a match lasts about 9 minutes). Everything is labelled "Sample data" on screen. Full-time results settle demo bets automatically.

## Odds for the big leagues
Odds are requested league by league, famous competitions first (Champions League, Premier League, La Liga...), then one general page per day. How many leagues per run: `SYNC_ODDS_LEAGUES` (default 6). A match only shows odds after its league has been fetched, which can take up to `SYNC_ODDS_MINUTES` after you start the server. Matches in smaller leagues may have no odds on the free plan.

## Tests
```powershell
npm.cmd test
```

## Project layout
```
server.js                 starts everything
src/config/               reads .env
src/db/                   pool, migrations (SQL), migrate + seed scripts
src/services/             business logic: auth, wallet (ledger), bets, odds, football, sync
src/routes/               HTTP API (thin handlers)
src/middleware/           auth, CSRF, validation, errors
src/providers/            sample data + API-Football adapter
src/realtime/             WebSocket server
src/lib/                  bet maths, settlement rules (unit tested)
public/                   customer website (css/theme.css = all colours/fonts)
admin/                    admin dashboard (served only to admins)
docs/PROVIDERS.md         data provider evaluation
```

## Logo
The logo files are in `public/img/` (`logo-full.png`, `logo-mark.png`, favicons and `og.jpg` for link previews). To change the logo, replace those files keeping the same names and sizes.

## Change the design
Edit `public/css/theme.css`: colours, fonts, odds buttons, radii, spacing, layout widths and the flag stripe are all variables.
To change the site name, use Admin > Settings.

## Real data (API-Football)
1. Read `docs/PROVIDERS.md` (licensing matters).
2. Create an account at api-football.com and copy your key from its dashboard.
3. In `.env`: `SPORTS_PROVIDER=api-football`, `API_FOOTBALL_KEY=...`, and set `API_FOOTBALL_DAILY_BUDGET` to your plan's daily limit.
4. Restart. Sample matches are hidden automatically. Check Admin > Overview and Errors after the first sync.
The adapter is written from the provider's documentation and has **not been tested with a live key**; verify a few odds against their dashboard.

## How the money is protected
- Money is whole cents. Every balance change is a row in the append-only `ledger` table (a database trigger blocks edits/deletes), written in the same transaction as the balance update.
- The database refuses negative balances. The wallet row is locked during a bet, so double-clicks and parallel requests can't overspend.
- Each slip carries an idempotency key, so a repeated submission never creates a second bet.
- Odds are re-read from the database when a bet is placed; if they changed, the bet is rejected and the user sees the new odds.
- Admin > Overview shows "Ledger mismatches", which must always be 0.

## Security included
bcrypt password hashing; random session tokens (only their hash is stored) in HttpOnly cookies; CSRF double-submit token; zod validation on every input; parameterised SQL everywhere; no `innerHTML` with data (XSS) plus a strict Content-Security-Policy; helmet headers; rate limits (global, login failures, sign-ups, bets, wallet); role checks enforced on the server for every `/api/admin` route and the admin pages themselves; generic errors in production; API keys only in `.env`, never sent to the browser.

## Production
1. Use a managed PostgreSQL (Neon, Supabase, Render, Railway...), set `DATABASE_URL` and `DATABASE_SSL=true`.
2. Set `NODE_ENV=production`, `TRUST_PROXY=1` (behind a proxy), serve over HTTPS (needed for secure cookies).
3. Build command: `npm ci`. Release command: `npm run db:migrate`. Start command: `npm start`.
4. Run `npm run db:seed` once to create the admin (use a strong `ADMIN_PASSWORD`, remove it from the environment afterwards).
5. Run a single server instance for now: live updates and the cache are in memory. Moving to several instances needs Redis (the cache sits behind `cacheService.js` for that purpose) and a pub/sub bridge for WebSockets.

## Two-factor login (recommended for admins)
1. Make a key (one time) and put it in `.env`:
   ```powershell
   node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
   ```
   Copy the 64 characters it prints into `TOTP_ENC_KEY=` in `.env`, then restart the server. Back this key up: without it, saved two-factor secrets cannot be read.
2. Run `npm.cmd run db:migrate` once (adds the two-factor columns).
3. Log in, open **Account**, click **Set up two-factor login**, add the key to an authenticator app, and enter the 6-digit code.
4. When you are happy, set `REQUIRE_ADMIN_2FA=true` in `.env` so every administrator must use it.

Lost your phone or password? On your own computer run:
`npm.cmd run admin:reset-password -- you@example.com NewStrongPassword123 --disable-2fa`

## Limited database user (do this before going online)
The website should not connect to the database as its owner. In your database's SQL editor run `docs/db-least-privilege.sql` (change the password in it first). Then in `.env`:
- `DATABASE_URL` = the new limited user (`habeshabet_app`), same host and database name as before
- `MIGRATE_DATABASE_URL` = your original owner connection string (only `db:migrate`, `db:seed` and the reset tool use it)

## Before ANY real-money step
Real-money betting needs a gambling licence in the jurisdiction you operate in and customers' country, an authorised payment provider (never store card numbers, CVVs, PINs or mobile-money passwords), age/identity verification (KYC), responsible-gambling tools, AML monitoring and a licensed odds feed. None of that is implemented, and the ledger is intentionally constrained to simulated entries until it is.

## Known limits
- The author has only run the unit tests and the browser screens with fake data. Database and API-key behaviour were verified by the site owner on a real machine.
- No Redis, no password reset by email (needs an email service account; use the reset tool above), no email verification.
- Football only. Markets: 1X2, double chance, over/under goals, both teams to score, draw no bet, first-half result, first-half goals, total corners, total cards, goals odd/even.
- Corner and card bets are settled from the provider's match statistics (1 extra request per finished match). If those numbers never arrive, the bet waits and an admin can enter them in Admin > Matches > Settle. Cards = yellow + red cards.
