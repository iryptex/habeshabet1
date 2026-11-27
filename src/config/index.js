'use strict';
require('dotenv').config();

const env = process.env;
const num = (v, d) => {
  const n = Number(v);
  return v !== undefined && v !== '' && Number.isFinite(n) ? n : d;
};

let trustProxy = false;
if (env.TRUST_PROXY) {
  trustProxy = env.TRUST_PROXY === 'true' ? true : Number.isNaN(Number(env.TRUST_PROXY)) ? env.TRUST_PROXY : Number(env.TRUST_PROXY);
}

let providerName = (env.SPORTS_PROVIDER || 'sample').toLowerCase();
if (providerName === 'api-football' && !env.API_FOOTBALL_KEY) {
  console.warn('[config] SPORTS_PROVIDER=api-football but API_FOOTBALL_KEY is empty. Using sample data instead.');
  providerName = 'sample';
}
if (!['sample', 'api-football'].includes(providerName)) {
  console.warn(`[config] Unknown SPORTS_PROVIDER "${providerName}". Using sample data instead.`);
  providerName = 'sample';
}

const config = {
  env: env.NODE_ENV || 'development',
  isProd: env.NODE_ENV === 'production',
  port: num(env.PORT, 3000),
  trustProxy,
  databaseUrl: env.DATABASE_URL || 'postgres://habeshabet:habeshabet@localhost:5432/habeshabet',
  dbSsl: env.DATABASE_SSL === 'true',
  sessionDays: num(env.SESSION_DAYS, 7),
  bcryptRounds: Math.min(14, Math.max(10, num(env.BCRYPT_ROUNDS, 12))),
  totpKey: env.TOTP_ENC_KEY || '',
  requireAdmin2fa: env.REQUIRE_ADMIN_2FA === 'true',
  admin: { email: (env.ADMIN_EMAIL || '').trim().toLowerCase(), password: env.ADMIN_PASSWORD || '' },
  providerName,
  apiFootball: {
    key: env.API_FOOTBALL_KEY || '',
    baseUrl: env.API_FOOTBALL_BASE_URL || 'https://v3.football.api-sports.io',
    bookmakerId: env.API_FOOTBALL_BOOKMAKER_ID || '',
    dailyBudget: num(env.API_FOOTBALL_DAILY_BUDGET, 100),
    maxOddsPages: num(env.API_FOOTBALL_MAX_ODDS_PAGES, 3), // the free plan allows pages 1-3 only; raise on a paid plan
  },
  sync: {
    daysAhead: num(env.SYNC_DAYS_AHEAD, 1),
    liveSeconds: num(env.SYNC_LIVE_SECONDS, 0) === 0 ? 0 : Math.max(15, num(env.SYNC_LIVE_SECONDS, 0)), // 0 = live updates off
    fixturesMinutes: Math.max(1, num(env.SYNC_FIXTURES_MINUTES, 180)),
    oddsLeaguesPerRun: Math.max(1, num(env.SYNC_ODDS_LEAGUES, 6)),
    oddsMinutes: Math.max(1, num(env.SYNC_ODDS_MINUTES, 240)),
  },
};

if (config.requireAdmin2fa && !config.totpKey) {
  throw new Error('REQUIRE_ADMIN_2FA=true needs TOTP_ENC_KEY (64 hex characters). See README.');
}
if (config.isProd && !env.DATABASE_URL) {
  throw new Error('DATABASE_URL must be set when NODE_ENV=production.');
}

module.exports = config;
