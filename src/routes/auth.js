'use strict';
const express = require('express');
const { z } = require('zod');
const rateLimit = require('express-rate-limit');
const config = require('../config');
const { validate } = require('../middleware/validate');
const { SESSION_COOKIE, requireAuth } = require('../middleware/auth');
const auth = require('../services/authService');
const { normalizePhone } = require('../lib/phone');
const { query } = require('../db/pool');

const router = express.Router();

const phoneSchema = z.string().trim().min(7, 'Enter a valid phone number.').max(25, 'Phone number is too long.')
  .transform((v, ctx) => {
    try {
      return normalizePhone(v);
    } catch (e) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: e.message || 'Enter a valid phone number.' });
      return z.NEVER;
    }
  });

const registerSchema = z.object({
  phone: phoneSchema,
  username: z.string().trim().regex(/^[A-Za-z0-9_]{3,20}$/, 'Username: 3-20 letters, numbers or underscores.'),
  password: z.string().min(10, 'Password must be at least 10 characters.').max(72, 'Password is too long (max 72).'),
});

const loginSchema = z.object({
  phone: phoneSchema,
  password: z.string().min(1).max(200),
  code: z.string().trim().regex(/^\d{6}$/, 'The code is 6 digits.').optional(),
});

const failedLoginLimit = rateLimit({ windowMs: 15 * 60000, limit: 10, skipSuccessfulRequests: true, standardHeaders: 'draft-7', legacyHeaders: false,
  message: { error: { code: 'RATE_LIMIT', message: 'Too many failed attempts. Try again in 15 minutes.' } } });
const registerLimit = rateLimit({ windowMs: 60 * 60000, limit: 10, standardHeaders: 'draft-7', legacyHeaders: false,
  message: { error: { code: 'RATE_LIMIT', message: 'Too many sign-ups from this network. Try again later.' } } });

function setSession(res, session) {
  res.cookie(SESSION_COOKIE, session.token, { httpOnly: true, sameSite: 'lax', secure: config.isProd, path: '/', expires: session.expires });
}

router.post('/register', registerLimit, validate(registerSchema), async (req, res, next) => {
  try {
    const { user, session } = await auth.register(req.valid, req.get('user-agent'));
    setSession(res, session);
    res.status(201).json({ user });
  } catch (e) { next(e); }
});

router.post('/login', failedLoginLimit, validate(loginSchema), async (req, res, next) => {
  try {
    const { user, session } = await auth.login(req.valid, req.get('user-agent'));
    setSession(res, session);
    res.json({ user });
  } catch (e) { next(e); }
});

router.post('/2fa/setup', failedLoginLimit, requireAuth, async (req, res, next) => {
  try { res.json(await auth.beginTwoFactor(req.user.id, req.user.phone || req.user.username)); } catch (e) { next(e); }
});
router.post('/2fa/enable', failedLoginLimit, requireAuth, validate(z.object({ code: z.string().trim().regex(/^\d{6}$/, 'The code is 6 digits.') })), async (req, res, next) => {
  try { await auth.enableTwoFactor(req.user.id, req.valid.code); res.json({ ok: true }); } catch (e) { next(e); }
});
router.post('/2fa/disable', failedLoginLimit, requireAuth, validate(z.object({ password: z.string().min(1).max(200), code: z.string().trim().regex(/^\d{6}$/, 'The code is 6 digits.') })), async (req, res, next) => {
  try { await auth.disableTwoFactor(req.user.id, req.valid.password, req.valid.code); res.json({ ok: true }); } catch (e) { next(e); }
});

router.post('/change-password', failedLoginLimit, requireAuth, validate(z.object({
  currentPassword: z.string().min(1).max(200),
  newPassword: z.string().min(10, 'Password must be at least 10 characters.').max(72, 'Password is too long (max 72).'),
})), async (req, res, next) => {
  try { await auth.changePassword(req.user.id, req.valid.currentPassword, req.valid.newPassword); res.json({ ok: true }); } catch (e) { next(e); }
});

router.post('/logout', async (req, res, next) => {
  try {
    await auth.logout(req.cookies[SESSION_COOKIE]);
    res.clearCookie(SESSION_COOKIE, { path: '/' });
    res.json({ ok: true });
  } catch (e) { next(e); }
});

router.get('/me', async (req, res, next) => {
  try {
    if (!req.user) return res.json({ user: null });
    const w = await query('SELECT balance_cents FROM wallets WHERE user_id = $1', [req.user.id]);
    res.json({ user: req.user, balanceCents: w.rows[0] ? w.rows[0].balance_cents : 0 });
  } catch (e) { next(e); }
});

module.exports = router;
