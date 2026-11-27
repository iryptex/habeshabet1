'use strict';
const { AppError } = require('../lib/errors');

/**
 * Normalizes user phone input into a clean canonical format.
 * Supports:
 * - Local Ethiopian mobile numbers: 09XXXXXXXX or 07XXXXXXXX (10 digits -> +2519XXXXXXXX / +2517XXXXXXXX)
 * - Short local Ethiopian mobile numbers without leading zero: 9XXXXXXXX or 7XXXXXXXX (9 digits -> +2519XXXXXXXX / +2517XXXXXXXX)
 * - Country code without plus: 2519XXXXXXXX or 2517XXXXXXXX (12 digits -> +2519XXXXXXXX / +2517XXXXXXXX)
 * - Explicit +251... or other international E.164 numbers (+<country><subscriber>, 8-15 digits)
 * - Strips spaces, dashes, dots, parentheses, and leading 00 international prefix.
 */
function normalizePhone(raw) {
  if (typeof raw !== 'string') {
    throw new AppError(400, 'BAD_PHONE', 'Enter a valid phone number (e.g. 0911223344, 0711223344, or +251911223344).');
  }
  let s = raw.trim().replace(/[\s().-]/g, '');
  if (!s) {
    throw new AppError(400, 'BAD_PHONE', 'Enter a valid phone number (e.g. 0911223344, 0711223344, or +251911223344).');
  }
  if (s.startsWith('00')) {
    s = '+' + s.slice(2);
  }
  if (/^0[79]\d{8}$/.test(s)) {
    s = '+251' + s.slice(1);
  } else if (/^[79]\d{8}$/.test(s)) {
    s = '+251' + s;
  } else if (/^251[79]\d{8}$/.test(s)) {
    s = '+' + s;
  } else if (!s.startsWith('+') && /^\d{8,15}$/.test(s)) {
    s = '+' + s;
  }
  if (!/^\+[1-9]\d{7,14}$/.test(s)) {
    throw new AppError(400, 'BAD_PHONE', 'Enter a valid phone number (e.g. 0911223344, 0711223344, or +251911223344).');
  }
  return s;
}

module.exports = { normalizePhone };
