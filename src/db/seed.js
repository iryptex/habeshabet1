'use strict';
require('dotenv').config();
if (process.env.MIGRATE_DATABASE_URL) process.env.DATABASE_URL = process.env.MIGRATE_DATABASE_URL;
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const config = require('../config');
const { normalizePhone } = require('../lib/phone');
const { pool, tx } = require('./pool');

async function main() {
  const rawAdminPhone = process.env.ADMIN_PHONE || config.admin.email || '+251911000000';
  let adminPhone;
  try {
    adminPhone = normalizePhone(rawAdminPhone);
  } catch (_) {
    adminPhone = '+251911000000';
  }
  let password = config.admin.password;
  let generated = false;
  if (!password) { password = crypto.randomBytes(12).toString('base64url'); generated = true; }
  if (password.length < 10) throw new Error('ADMIN_PASSWORD must be at least 10 characters.');

  const hash = await bcrypt.hash(password, config.bcryptRounds);
  const created = await tx(async (c) => {
    const exists = await c.query('SELECT id FROM users WHERE phone = $1', [adminPhone]);
    if (exists.rowCount) {
      await c.query("UPDATE users SET role = 'admin', status = 'active' WHERE id = $1", [exists.rows[0].id]);
      return false;
    }
    const u = await c.query(
      "INSERT INTO users (phone, customer_code, username, password_hash, role) VALUES ($1, 'HB-100001', 'admin', $2, 'admin') ON CONFLICT DO NOTHING RETURNING id",
      [adminPhone, hash]
    );
    if (!u.rowCount) throw new Error("The username 'admin' is taken by another account.");
    await c.query('INSERT INTO wallets (user_id) VALUES ($1)', [u.rows[0].id]);
    return true;
  });
  if (!created) console.log(`Admin ${adminPhone} already exists (kept its password, ensured the admin role).`);
  else {
    console.log(`Admin account created: ${adminPhone}`);
    if (generated) console.log(`Generated password (shown only once, save it now): ${password}`);
  }
}

main().catch((e) => { console.error('Seed failed:', e.message); process.exitCode = 1; }).finally(() => pool.end());
