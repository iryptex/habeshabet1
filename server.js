'use strict';
const http = require('http');
const config = require('./src/config');
const { pool, query } = require('./src/db/pool');
const { createApp } = require('./src/app');
const ws = require('./src/realtime/ws');
const auth = require('./src/services/authService');
const sync = require('./src/services/syncService');
const sample = require('./src/providers/sample');
const { getRealProvider } = require('./src/providers');
const { logError } = require('./src/services/errorLog');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Hosted databases (like Neon's free plan) go to sleep and can be slow to wake up,
// so try several times before giving up.
async function waitForDatabase() {
  const attempts = 8;
  for (let i = 1; i <= attempts; i++) {
    try {
      await query('SELECT 1');
      await query('SELECT 1 FROM users LIMIT 1');
      return;
    } catch (err) {
      if (err.code === '42P01') {
        console.error('\nTables are missing. Run:  npm.cmd run db:setup');
        process.exit(1);
      }
      console.log(`Database not ready (attempt ${i} of ${attempts}): ${err.message || err.code}`);
      if (i < attempts) { console.log('Trying again in 5 seconds...'); await sleep(5000); }
    }
  }
  console.error('\nCould not reach the database. Check DATABASE_URL in .env and your internet connection.');
  process.exit(1);
}

const { migrate } = require('./src/db/migrate');

async function main() {
  try {
    await migrate();
  } catch (err) {
    if (err.code !== 'ECONNREFUSED') {
      console.log('[migrate] Notice:', err.message);
    }
  }
  await waitForDatabase();

  const server = http.createServer(createApp());
  const stops = [ws.attach(server)];

  const provider = getRealProvider();
  if (provider) {
    console.log(`[sports] Using provider: ${provider.name} (daily budget ${config.apiFootball.dailyBudget} requests)`);
    stops.push(sync.start(provider));
  } else {
    console.log('[sports] SAMPLE DATA mode: fictional teams, simulated odds. Not real matches.');
    stops.push(sample.start());
  }

  const cleanup = setInterval(() => auth.purgeExpiredSessions().catch(() => {}), 3600000);
  stops.push(() => clearInterval(cleanup));

  server.listen(config.port, () => console.log(`HabeshaBet running at http://localhost:${config.port}`));

  const shutdown = (sig) => {
    console.log(`\n${sig} received, shutting down...`);
    stops.forEach((s) => { try { s(); } catch (_) { /* ignore */ } });
    server.close(() => pool.end().then(() => process.exit(0)));
    setTimeout(() => process.exit(0), 5000).unref();
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

process.on('unhandledRejection', (err) => logError('unhandledRejection', err));
main();
