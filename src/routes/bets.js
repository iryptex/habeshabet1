'use strict';
const express = require('express');
const { z } = require('zod');
const rateLimit = require('express-rate-limit');
const { validate } = require('../middleware/validate');
const { requireAuth } = require('../middleware/auth');
const bets = require('../services/betService');

const router = express.Router();
router.use(requireAuth);

const placeSchema = z.object({
  type: z.enum(['single', 'accumulator']),
  stakeCents: z.number().int().positive().max(1e9),
  selectionIds: z.array(z.number().int().positive()).min(1).max(30),
  expectedOdds: z.record(z.string(), z.number()),
  idempotencyKey: z.string().regex(/^[A-Za-z0-9-]{8,64}$/, 'Invalid idempotency key.'),
});
const placeLimit = rateLimit({ windowMs: 60000, limit: 30, standardHeaders: 'draft-7', legacyHeaders: false,
  message: { error: { code: 'RATE_LIMIT', message: 'Too many bets too quickly. Wait a moment.' } } });

router.post('/', placeLimit, validate(placeSchema), async (req, res, next) => {
  try {
    const result = await bets.placeBet(req.user, req.valid);
    res.status(result.replayed ? 200 : 201).json(result);
  } catch (e) { next(e); }
});

router.get('/', validate(z.object({
  before: z.coerce.number().int().positive().optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
  status: z.enum(['pending', 'won', 'lost', 'void']).optional(),
}), 'query'), async (req, res, next) => {
  try { res.json({ bets: await bets.listBets(req.user.id, req.valid) }); } catch (e) { next(e); }
});

module.exports = router;
