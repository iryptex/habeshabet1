'use strict';
const express = require('express');
const settings = require('../services/settingsService');
const router = express.Router();

// Public, non-sensitive settings the website needs.
router.get('/', async (req, res, next) => {
  try {
    const s = await settings.getAll();
    res.json({
      siteName: s.siteName, currencyLabel: 'DEMO',
      minStakeCents: s.minStakeCents, maxStakeCents: s.maxStakeCents, maxLegs: s.maxLegs,
      maxDemoDepositCents: s.maxDemoDepositCents, maxTotalOddsMilli: s.maxTotalOddsMilli,
    });
  } catch (e) { next(e); }
});
module.exports = router;
