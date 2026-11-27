'use strict';
const { query } = require('../db/pool');

/** Best-effort: never throws, so logging can't break a request. */
async function logError(source, err, { path = null, userId = null } = {}) {
  try {
    console.error(`[${source}]`, err && err.message ? err.message : err);
    await query('INSERT INTO error_log (source, message, stack, path, user_id) VALUES ($1,$2,$3,$4,$5)', [
      source,
      String((err && err.message) || err).slice(0, 1000),
      err && err.stack ? String(err.stack).slice(0, 4000) : null,
      path,
      userId,
    ]);
  } catch (_) { /* ignore */ }
}
module.exports = { logError };
