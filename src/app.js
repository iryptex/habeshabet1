'use strict';
const path = require('path');
const express = require('express');
const helmet = require('helmet');
const cookieParser = require('cookie-parser');
const rateLimit = require('express-rate-limit');
const config = require('./config');
const { csrf } = require('./middleware/csrf');
const { attachUser, requireAdminPage } = require('./middleware/auth');
const { notFound, errorHandler } = require('./middleware/errors');

function createApp() {
  const app = express();
  app.disable('x-powered-by');
  if (config.trustProxy) app.set('trust proxy', config.trustProxy);

  // Secure HTTP headers, including a Content-Security-Policy that only allows our own scripts.
  app.use(helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", 'https://fonts.googleapis.com'],
        fontSrc: ["'self'", 'https://fonts.gstatic.com'],
        imgSrc: ["'self'", 'data:', 'https:'],
        connectSrc: ["'self'", 'ws:', 'wss:'],
        objectSrc: ["'none'"],
        frameAncestors: ["'none'"],
        baseUri: ["'self'"],
        formAction: ["'self'"],
        upgradeInsecureRequests: config.isProd ? [] : null,
      },
    },
  }));
  app.use(express.json({ limit: '20kb' }));
  app.use(cookieParser());
  app.use(csrf);

  app.use('/api', rateLimit({ windowMs: 60000, limit: 300, standardHeaders: 'draft-7', legacyHeaders: false,
    message: { error: { code: 'RATE_LIMIT', message: 'Too many requests. Slow down a little.' } } }));
  app.use('/api', attachUser);

  app.use('/api/config', require('./routes/config'));
  app.use('/api/auth', require('./routes/auth'));
  app.use('/api/football', require('./routes/football'));
  app.use('/api/bets', require('./routes/bets'));
  app.use('/api/wallet', require('./routes/wallet'));
  app.use('/api/admin', require('./routes/admin'));

  app.get('/healthz', (req, res) => res.json({ ok: true }));

  // The admin pages are NOT in /public: they are only served to a logged-in administrator.
  const adminDir = path.join(__dirname, '..', 'admin');
  app.get('/admin', attachUser, requireAdminPage, (req, res) => res.sendFile(path.join(adminDir, 'index.html')));
  app.use('/admin/assets', attachUser, requireAdminPage, express.static(path.join(adminDir, 'assets')));

  app.use(express.static(path.join(__dirname, '..', 'public'), { maxAge: config.isProd ? '1h' : 0 }));
  app.use(notFound);
  app.use(errorHandler);
  return app;
}
module.exports = { createApp };
