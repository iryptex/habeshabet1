'use strict';
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const config = require('../config');
const { tx, query } = require('../db/pool');
const { AppError } = require('../lib/errors');
const { normalizePhone } = require('../lib/phone');
const wallet = require('./walletService');
const settings = require('./settingsService');
const totp = require('../lib/totp');

const hashToken = (t) => crypto.createHash('sha256').update(t).digest('hex');
const DUMMY_HASH = bcrypt.hashSync('not-a-real-password', config.bcryptRounds);

async function createSession(userId, userAgent) {
  const token = crypto.randomBytes(32).toString('hex');
  const expires = new Date(Date.now() + config.sessionDays * 86400000);
  await query('INSERT INTO sessions (token_hash, user_id, expires_at, user_agent) VALUES ($1,$2,$3,$4)', [
    hashToken(token), userId, expires, (userAgent || '').slice(0, 200),
  ]);
  return { token, expires };
}

async function generateCustomerCode(c, userId) {
  const baseCode = 'HB-' + String(100000 + Number(userId));
  const check = await c.query('SELECT 1 FROM users WHERE customer_code = $1 AND id <> $2 LIMIT 1', [baseCode, userId]);
  if (!check.rowCount) return baseCode;
  for (let i = 0; i < 10; i++) {
    const suffix = crypto.randomInt(100000, 999999);
    const candidate = `HB-${suffix}`;
    const dup = await c.query('SELECT 1 FROM users WHERE customer_code = $1 LIMIT 1', [candidate]);
    if (!dup.rowCount) return candidate;
  }
  return `HB-${userId}-${crypto.randomInt(1000, 9999)}`;
}

async function register({ phone, username, password }, userAgent) {
  const cleanPhone = normalizePhone(phone);
  const hash = await bcrypt.hash(password, config.bcryptRounds);
  const s = await settings.getAll();
  const user = await tx(async (c) => {
    let r;
    try {
      const tempCode = 'TMP-' + crypto.randomUUID().slice(0, 12);
      r = await c.query(
        'INSERT INTO users (phone, customer_code, username, password_hash) VALUES ($1,$2,$3,$4) RETURNING id, phone, customer_code, username, role',
        [cleanPhone, tempCode, username, hash]
      );
      const finalCode = await generateCustomerCode(c, r.rows[0].id);
      const upd = await c.query(
        'UPDATE users SET customer_code = $2 WHERE id = $1 RETURNING id, phone, customer_code, username, role',
        [r.rows[0].id, finalCode]
      );
      r = upd;
    } catch (e) {
      if (e.code === '23505') throw new AppError(409, 'ACCOUNT_EXISTS', 'That phone number or username is already registered.');
      throw e;
    }
    await c.query('INSERT INTO wallets (user_id) VALUES ($1)', [r.rows[0].id]);
    if (s.welcomeCreditsCents > 0) {
      await wallet.applyEntry(c, r.rows[0].id, 'demo_deposit', s.welcomeCreditsCents, { memo: 'Welcome demo credits (simulation)' });
    }
    return r.rows[0];
  });
  return { user, session: await createSession(user.id, userAgent) };
}

async function login({ phone, password, code }, userAgent) {
  const cleanPhone = normalizePhone(phone);
  const r = await query(
    'SELECT id, phone, customer_code, username, role, status, password_hash, totp_enabled, totp_secret_enc, totp_last_step FROM users WHERE phone = $1',
    [cleanPhone]
  );
  const row = r.rows[0];
  const ok = await bcrypt.compare(password, row ? row.password_hash : DUMMY_HASH);
  if (!row || !ok) throw new AppError(401, 'BAD_LOGIN', 'Phone number or password is incorrect.');
  if (row.status !== 'active') throw new AppError(403, 'SUSPENDED', 'This account is suspended.');
  if (row.totp_enabled) {
    if (!code) throw new AppError(401, 'TOTP_REQUIRED', 'Enter the 6-digit code from your authenticator app.');
    const step = totp.verify(totp.decrypt(row.totp_secret_enc, config.totpKey), code, Date.now(), row.totp_last_step);
    const used = step && (await query('UPDATE users SET totp_last_step = $2 WHERE id = $1 AND totp_last_step < $2 RETURNING id', [row.id, step]));
    if (!step || !used.rowCount) throw new AppError(401, 'BAD_CODE', 'That code is incorrect or was already used.');
  }
  await query('UPDATE users SET last_login_at = now() WHERE id = $1', [row.id]);
  const { password_hash, status, totp_enabled, totp_secret_enc, totp_last_step, ...user } = row;
  return { user, session: await createSession(user.id, userAgent) };
}

function needKey() {
  if (!config.totpKey) throw new AppError(503, 'TOTP_NOT_CONFIGURED', 'Two-factor login is not switched on for this server (TOTP_ENC_KEY is missing in .env).');
}
async function beginTwoFactor(userId, label) {
  needKey();
  const u = await query('SELECT totp_enabled FROM users WHERE id = $1', [userId]);
  if (u.rows[0].totp_enabled) throw new AppError(409, 'ALREADY_ENABLED', 'Two-factor login is already on.');
  const secret = totp.generateSecret();
  await query('UPDATE users SET totp_secret_enc = $2, totp_last_step = 0 WHERE id = $1', [userId, totp.encrypt(secret, config.totpKey)]);
  const site = (await settings.getAll()).siteName;
  return { secret, otpauthUrl: totp.otpauthUrl(secret, label, site) };
}
async function enableTwoFactor(userId, code) {
  needKey();
  const u = await query('SELECT totp_secret_enc, totp_enabled FROM users WHERE id = $1', [userId]);
  const row = u.rows[0];
  if (!row.totp_secret_enc || row.totp_enabled) throw new AppError(409, 'NOT_PENDING', 'Start the setup first.');
  const step = totp.verify(totp.decrypt(row.totp_secret_enc, config.totpKey), code, Date.now(), 0);
  if (!step) throw new AppError(400, 'BAD_CODE', 'That code is incorrect. Check the time on your phone and try again.');
  await query('UPDATE users SET totp_enabled = true, totp_last_step = $2 WHERE id = $1', [userId, step]);
}
async function disableTwoFactor(userId, password, code) {
  needKey();
  const u = await query('SELECT password_hash, totp_secret_enc, totp_enabled, totp_last_step FROM users WHERE id = $1', [userId]);
  const row = u.rows[0];
  if (!row.totp_enabled) throw new AppError(409, 'NOT_ENABLED', 'Two-factor login is not on.');
  if (!(await bcrypt.compare(password, row.password_hash))) throw new AppError(401, 'BAD_LOGIN', 'Password is incorrect.');
  if (!totp.verify(totp.decrypt(row.totp_secret_enc, config.totpKey), code, Date.now(), row.totp_last_step)) throw new AppError(401, 'BAD_CODE', 'That code is incorrect.');
  await query('UPDATE users SET totp_enabled = false, totp_secret_enc = NULL, totp_last_step = 0 WHERE id = $1', [userId]);
}

async function changePassword(userId, currentPassword, newPassword) {
  const r = await query('SELECT password_hash FROM users WHERE id = $1', [userId]);
  const row = r.rows[0];
  if (!row || !(await bcrypt.compare(currentPassword, row.password_hash))) {
    throw new AppError(401, 'BAD_LOGIN', 'Current password is incorrect.');
  }
  const hash = await bcrypt.hash(newPassword, config.bcryptRounds);
  await query('UPDATE users SET password_hash = $2 WHERE id = $1', [userId, hash]);
}

async function logout(token) {
  if (token) await query('DELETE FROM sessions WHERE token_hash = $1', [hashToken(token)]);
}

async function purgeExpiredSessions() {
  await query('DELETE FROM sessions WHERE expires_at < now()');
}

module.exports = { register, login, logout, hashToken, purgeExpiredSessions, beginTwoFactor, enableTwoFactor, disableTwoFactor, changePassword };
