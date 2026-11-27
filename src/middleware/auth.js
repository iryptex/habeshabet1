'use strict';
const config = require('../config');
const { query } = require('../db/pool');
const { AppError } = require('../lib/errors');
const { hashToken } = require('../services/authService');

const SESSION_COOKIE = 'hb_session';

/** Looks up the logged-in user (fresh from the database on every request, so role/suspension changes apply at once). */
async function attachUser(req, res, next) {
  try {
    req.user = null;
    const token = req.cookies[SESSION_COOKIE];
    if (typeof token === 'string' && /^[a-f0-9]{64}$/.test(token)) {
      const r = await query(
        `SELECT u.id, u.phone, u.customer_code, u.username, u.role, u.totp_enabled FROM sessions s JOIN users u ON u.id = s.user_id
          WHERE s.token_hash = $1 AND s.expires_at > now() AND u.status = 'active'`,
        [hashToken(token)]
      );
      req.user = r.rows[0] || null;
    }
    next();
  } catch (err) { next(err); }
}
const requireAuth = (req, res, next) => (req.user ? next() : next(new AppError(401, 'LOGIN_REQUIRED', 'Please log in first.')));
const requireAdmin = (req, res, next) => {
  if (!req.user) return next(new AppError(401, 'LOGIN_REQUIRED', 'Please log in first.'));
  if (req.user.role !== 'admin') return next(new AppError(403, 'FORBIDDEN', 'Administrator access required.'));
  if (config.requireAdmin2fa && !req.user.totp_enabled) return next(new AppError(403, 'TWO_FACTOR_REQUIRED', 'Administrators must switch on two-factor login first (Account page).'));
  next();
};
// For browser pages (not JSON): send non-admins back to the shop.
const requireAdminPage = (req, res, next) => {
  if (!req.user || req.user.role !== 'admin') return res.redirect('/#/login');
  if (config.requireAdmin2fa && !req.user.totp_enabled) return res.redirect('/#/account');
  next();
};

module.exports = { attachUser, requireAuth, requireAdmin, requireAdminPage, SESSION_COOKIE };
