'use strict';
const express = require('express');
const { z } = require('zod');
const rateLimit = require('express-rate-limit');
const { validate } = require('../middleware/validate');
const { requireAuth } = require('../middleware/auth');
const wallet = require('../services/walletService');

const router = express.Router();
router.use(requireAuth);

const amountSchema = z.object({ amountCents: z.number().int().positive().max(1e9) });
const limiter = rateLimit({ windowMs: 60000, limit: 20, standardHeaders: 'draft-7', legacyHeaders: false });

router.get('/', validate(z.object({ before: z.coerce.number().int().positive().optional() }), 'query'), async (req, res, next) => {
  try { res.json(await wallet.getWallet(req.user.id, { before: req.valid.before || null })); } catch (e) { next(e); }
});
router.post('/deposit', limiter, validate(amountSchema), async (req, res, next) => {
  try { res.json({ balanceCents: await wallet.deposit(req.user.id, req.valid.amountCents) }); } catch (e) { next(e); }
});
router.post('/withdraw', limiter, validate(amountSchema), async (req, res, next) => {
  try { res.json({ balanceCents: await wallet.withdraw(req.user.id, req.valid.amountCents) }); } catch (e) { next(e); }
});

module.exports = router;
