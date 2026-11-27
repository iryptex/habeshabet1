'use strict';
require('dotenv').config();
if (process.env.MIGRATE_DATABASE_URL) process.env.DATABASE_URL = process.env.MIGRATE_DATABASE_URL;
const bcrypt = require('bcryptjs');
const config = require('../src/config');
const { normalizePhone } = require('../lib/phone');
const { pool, query } = require('../src/db/pool');

async function main() {
  const [rawPhone, password, flag] = process.argv.slice(2);
  if (!rawPhone || !password) throw new Error('Usage: npm.cmd run admin:reset-password -- +251911223344 newPassword [--disable-2fa]');
  if (password.length < 10 || password.length > 72) throw new Error('The new password must be 10 to 72 characters.');
  const phone = normalizePhone(rawPhone);
  const hash = await bcrypt.hash(password, config.bcryptRounds);
  const r = await query(
    `UPDATE users SET password_hash = $2,
       totp_enabled = CASE WHEN $3 THEN false ELSE totp_enabled END,
       totp_secret_enc = CASE WHEN $3 THEN NULL ELSE totp_secret_enc END
     WHERE phone = $1 RETURNING id`, [phone, hash, flag === '--disable-2fa']);
  if (!r.rowCount) throw new Error('No user with that phone number.');
  await query('DELETE FROM sessions WHERE user_id = $1', [r.rows[0].id]);
  console.log('Password changed and all sessions signed out.' + (flag === '--disable-2fa' ? ' Two-factor login switched off.' : ''));
}
main().catch((e) => { console.error(e.message); process.exitCode = 1; }).finally(() => pool.end());
