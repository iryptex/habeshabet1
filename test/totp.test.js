'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const T = require('../src/lib/totp');

test('matches the RFC 6238 test vector', () => {
  const secret = Buffer.from('12345678901234567890');
  assert.equal(T.hotp(secret, Math.floor(59 / 30)), '287082');
  assert.equal(T.hotp(secret, Math.floor(1111111109 / 30)), '081804');
  assert.equal(T.verify(T.base32Encode(secret), '287082', 59000, 0), 1);
});
test('a code cannot be reused and wrong codes fail', () => {
  const s = T.base32Encode(Buffer.from('12345678901234567890'));
  assert.equal(T.verify(s, '287082', 59000, 1), null); // step 1 already used
  assert.equal(T.verify(s, '000000', 59000, 0), null);
  assert.equal(T.verify(s, 'abc123', 59000, 0), null);
});
test('base32 round trip and secret encryption', () => {
  const buf = Buffer.from('hello world 123');
  assert.deepEqual(T.base32Decode(T.base32Encode(buf)), buf);
  const key = 'a'.repeat(64);
  const blob = T.encrypt('JBSWY3DPEHPK3PXP', key);
  assert.notEqual(blob, 'JBSWY3DPEHPK3PXP');
  assert.equal(T.decrypt(blob, key), 'JBSWY3DPEHPK3PXP');
  assert.throws(() => T.decrypt(blob, 'b'.repeat(64)));
});
