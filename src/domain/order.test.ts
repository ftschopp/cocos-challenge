import Decimal from 'decimal.js';
import { describe, expect, it } from 'vitest';
import { canCancel, evaluateOrder, resolveSize, sharesForAmount } from './order';

const d = (value: number | string) => new Decimal(value);

describe('sharesForAmount', () => {
  it('returns whole shares only', () => {
    expect(sharesForAmount(d(10_000), d('925.85'))).toBe(10);
    expect(sharesForAmount(d('1851.70'), d('925.85'))).toBe(2);
    expect(sharesForAmount(d(900), d('925.85'))).toBe(0);
  });
});

describe('resolveSize', () => {
  it('uses the size as is, or the whole shares an amount buys', () => {
    expect(resolveSize({ size: 7 }, d('925.85'))).toBe(7);
    expect(resolveSize({ amount: d(10_000) }, d('925.85'))).toBe(10);
  });

  it('cannot size an amount without a price', () => {
    expect(resolveSize({ amount: d(10_000) }, null)).toBe(0);
    expect(resolveSize({ size: 7 }, null)).toBe(7);
  });
});

describe('evaluateOrder', () => {
  const buy = { side: 'BUY' as const, availableCash: d(1_000) };
  const sell = { side: 'SELL' as const, availableShares: 10 };

  it('fills MARKET orders and leaves LIMIT orders open', () => {
    expect(evaluateOrder({ ...buy, type: 'MARKET', price: d(100), size: 5 })).toEqual({
      status: 'FILLED',
      rejectionReason: null,
    });
    expect(evaluateOrder({ ...sell, type: 'LIMIT', price: d(100), size: 5 })).toEqual({
      status: 'NEW',
      rejectionReason: null,
    });
  });

  it('allows spending exactly the available cash or selling exactly the available shares', () => {
    expect(evaluateOrder({ ...buy, type: 'MARKET', price: d(100), size: 10 }).status).toBe(
      'FILLED',
    );
    expect(evaluateOrder({ ...sell, type: 'MARKET', price: d(100), size: 10 }).status).toBe(
      'FILLED',
    );
  });

  it.each([
    ['NO_MARKET_PRICE', { ...buy, type: 'MARKET' as const, price: null, size: 5 }],
    ['AMOUNT_TOO_LOW', { ...buy, type: 'MARKET' as const, price: d(100), size: 0 }],
    ['INSUFFICIENT_FUNDS', { ...buy, type: 'LIMIT' as const, price: d('100.01'), size: 10 }],
    ['INSUFFICIENT_SHARES', { ...sell, type: 'MARKET' as const, price: d(100), size: 11 }],
  ])('rejects with %s', (rejectionReason, order) => {
    expect(evaluateOrder(order)).toEqual({ status: 'REJECTED', rejectionReason });
  });
});

describe('canCancel', () => {
  it('allows cancelling only open orders', () => {
    expect(canCancel({ status: 'NEW' })).toBe(true);
    expect(canCancel({ status: 'FILLED' })).toBe(false);
    expect(canCancel({ status: 'REJECTED' })).toBe(false);
    expect(canCancel({ status: 'CANCELLED' })).toBe(false);
  });
});
