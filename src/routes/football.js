'use strict';
const express = require('express');
const { z } = require('zod');
const { validate } = require('../middleware/validate');
const football = require('../services/footballService');
const sync = require('../services/syncService');

const router = express.Router();

const listSchema = z.object({
  status: z.enum(['all', 'live', 'upcoming', 'finished']).default('all'),
  leagueId: z.coerce.number().int().positive().optional(),
  country: z.string().trim().max(60).optional(),
  q: z.string().trim().max(40).optional(),
  featured: z.enum(['1', '0']).optional().transform((v) => v === '1'),
  withOdds: z.enum(['1', '0']).optional().transform((v) => v === '1'),
  limit: z.coerce.number().int().min(1).max(100).default(60),
  offset: z.coerce.number().int().min(0).max(5000).default(0),
});

router.get('/matches', validate(listSchema, 'query'), async (req, res, next) => {
  try { res.json({ matches: await football.listMatches(req.valid) }); } catch (e) { next(e); }
});
router.get('/matches/:id', validate(z.object({ id: z.coerce.number().int().positive() }), 'params'), async (req, res, next) => {
  try { res.json({ match: await football.getMatch(req.valid.id) }); } catch (e) { next(e); }
});
router.get('/leagues', async (req, res, next) => {
  try { res.json({ leagues: await football.listLeagues() }); } catch (e) { next(e); }
});
router.get('/meta', async (req, res, next) => {
  try { res.json(await football.getMeta({ provider: sync.state.provider, lastFixtures: sync.state.lastFixtures, lastLive: sync.state.lastLive })); } catch (e) { next(e); }
});

module.exports = router;
