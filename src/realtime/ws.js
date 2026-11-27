'use strict';
const { WebSocketServer } = require('ws');
const bus = require('./bus');

const MAX_CLIENTS = 5000;

function attach(server) {
  const wss = new WebSocketServer({
    server,
    path: '/ws',
    maxPayload: 1024,
    verifyClient: ({ origin, req }, done) => {
      // Only pages served by this site may connect.
      if (origin) {
        try { if (new URL(origin).host !== req.headers.host) return done(false, 403, 'Forbidden'); } catch (_) { return done(false, 403, 'Forbidden'); }
      }
      done(true);
    },
  });
  wss.on('connection', (ws) => {
    if (wss.clients.size > MAX_CLIENTS) return ws.close(1013, 'busy');
    ws.isAlive = true;
    ws.on('pong', () => { ws.isAlive = true; });
    ws.on('error', () => {});
    ws.on('message', () => {}); // clients only listen
  });
  const onEvent = (msg) => {
    const data = JSON.stringify(msg);
    for (const c of wss.clients) if (c.readyState === 1) c.send(data);
  };
  bus.on('event', onEvent);
  const hb = setInterval(() => {
    for (const c of wss.clients) {
      if (!c.isAlive) { c.terminate(); continue; }
      c.isAlive = false;
      c.ping();
    }
  }, 30000);
  return () => { clearInterval(hb); bus.off('event', onEvent); wss.close(); };
}
module.exports = { attach };
