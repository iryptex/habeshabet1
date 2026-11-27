'use strict';
const config = require('../config');
const { AppError } = require('../lib/errors');
const { logError } = require('../services/errorLog');

function notFound(req, res, next) {
  if (req.path.startsWith('/api')) return next(new AppError(404, 'NOT_FOUND', 'Not found.'));
  res.status(404).type('text').send('Page not found');
}

// eslint-disable-next-line no-unused-vars
function errorHandler(err, req, res, next) {
  if (err.type === 'entity.parse.failed') err = new AppError(400, 'BAD_JSON', 'Request body is not valid JSON.');
  if (err.type === 'entity.too.large') err = new AppError(413, 'TOO_LARGE', 'Request is too large.');
  if (err instanceof AppError) {
    return res.status(err.status).json({ error: { code: err.code, message: err.message, details: err.details } });
  }
  logError('http', err, { path: req.path, userId: req.user ? req.user.id : null });
  // Never leak internals (stack traces, SQL) to the browser in production.
  res.status(500).json({ error: { code: 'SERVER_ERROR', message: config.isProd ? 'Something went wrong on our side.' : err.message } });
}
module.exports = { notFound, errorHandler };
