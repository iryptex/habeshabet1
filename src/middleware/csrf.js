'use strict';
const crypto = require('crypto');
const config = require('../config');
const { AppError } = require('../lib/errors');

const CSRF_COOKIE = 'hb_csrf';

/**
 * Double-submit cookie protection. The site sets a random cookie; the page's JavaScript copies it
 * into the X-CSRF-Token header on every POST/PATCH/PUT/DELETE. A hostile website cannot read our
 * cookie, so it cannot forge the header.
 */
function csrf(req, res, next) {
  let token = req.cookies[CSRF_COOKIE];
  if (typeof token !== 'string' || !/^[a-f0-9]{48}$/.test(token)) {
    token = crypto.randomBytes(24).toString('hex');
    res.cookie(CSRF_COOKIE, token, { httpOnly: false, sameSite: 'lax', secure: config.isProd, path: '/', maxAge: 30 * 86400000 });
    req.cookies[CSRF_COOKIE] = token;
  }
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  const sent = req.get('x-csrf-token') || '';
  const ok = sent.length === token.length && crypto.timingSafeEqual(Buffer.from(sent), Buffer.from(token));
  if (!ok) return next(new AppError(403, 'CSRF', 'Security token missing or invalid. Refresh the page and try again.'));
  next();
}
module.exports = { csrf, CSRF_COOKIE };
