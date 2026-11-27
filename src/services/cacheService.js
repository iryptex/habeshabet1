'use strict';
/**
 * Tiny in-memory cache with TTL and "in-flight" de-duplication.
 * It is deliberately behind this small interface so Redis can replace it later
 * (needed only when you run more than one server instance).
 */
const store = new Map();
const inflight = new Map();

function get(key) {
  const hit = store.get(key);
  if (!hit) return undefined;
  if (hit.expires < Date.now()) { store.delete(key); return undefined; }
  return hit.value;
}
function set(key, value, ttlMs) {
  store.set(key, { value, expires: Date.now() + ttlMs });
  if (store.size > 2000) for (const [k, v] of store) if (v.expires < Date.now()) store.delete(k);
}
function del(prefix) {
  for (const k of store.keys()) if (k.startsWith(prefix)) store.delete(k);
}
async function wrap(key, ttlMs, fn) {
  const cached = get(key);
  if (cached !== undefined) return cached;
  if (inflight.has(key)) return inflight.get(key);
  const p = Promise.resolve().then(fn).then((v) => { set(key, v, ttlMs); return v; }).finally(() => inflight.delete(key));
  inflight.set(key, p);
  return p;
}
module.exports = { get, set, del, wrap };
