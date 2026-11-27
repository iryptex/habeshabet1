'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const M = require('../src/lib/betMath');

test('parseMoneyToCents accepts valid amounts only', () => {
  assert.equal(M.parseMoneyToCents('12.50'), 1250);
  assert.equal(M.parseMoneyToCents('12.5'), 1250);
  assert.equal(M.parseMoneyToCents('7'), 700);
  assert.equal(M.parseMoneyToCents('0.05'), 5);
  for (const bad of ['', '-1', '1.234', 'abc', '1e3', '1,5', '  ', null, '1.']) assert.equal(M.parseMoneyToCents(bad), null, String(bad));
});

test('single payout uses integer maths and rounds down', () => {
  assert.equal(M.payoutCents(1000, M.toMilli(1.85)), 1850);
  assert.equal(M.payoutCents(333, M.toMilli(1.5)), 499); // 499.5 -> 499
});

test('accumulator odds multiply with stable rounding', () => {
  const odds = [1.5, 2.0, 1.8].map(M.toMilli);
  assert.equal(M.accumulatorOddsMilli(odds), 5400);
  assert.equal(M.payoutCents(1000, 5400), 5400);
});

test('toMilli is exact for two-decimal odds', () => {
  for (let i = 101; i < 5000; i++) assert.equal(M.toMilli(i / 100), i * 10);
});
