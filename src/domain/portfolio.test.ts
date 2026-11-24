import Decimal from 'decimal.js';
import { describe, expect, it } from 'vitest';
import { round2 } from '@/lib/money';
import { computeHoldings, type Trade, valueHolding } from './portfolio';

const trade = (instrumentId: number, side: Trade['side'], size: number, price: number): Trade => ({
  instrumentId,
  side,
  size,
  price: new Decimal(price),
});

const summarize = (trades: Trade[]) =>
  computeHoldings(trades).map((holding) => ({
    instrumentId: holding.instrumentId,
    quantity: holding.quantity,
    costBasis: holding.costBasis.toNumber(),
  }));

describe('computeHoldings', () => {
  it("reproduces user 1's seed positions and hides the oversold one", () => {
    const seed = [
      trade(47, 'BUY', 50, 930),
      trade(47, 'SELL', 10, 940),
      trade(31, 'BUY', 20, 1540),
      trade(54, 'BUY', 500, 250),
      trade(31, 'SELL', 30, 1530), // sells more than held (seed inconsistency)
    ];

    expect(summarize(seed)).toEqual([
      { instrumentId: 47, quantity: 40, costBasis: 37_200 },
      { instrumentId: 54, quantity: 500, costBasis: 125_000 },
    ]);
  });

  it('weights the average cost across buys', () => {
    expect(summarize([trade(1, 'BUY', 10, 100), trade(1, 'BUY', 30, 200)])).toEqual([
      { instrumentId: 1, quantity: 40, costBasis: 7_000 },
    ]);
  });

  it('keeps the average cost unchanged on partial sells', () => {
    const [holding] = computeHoldings([
      trade(1, 'BUY', 10, 100),
      trade(1, 'BUY', 30, 200),
      trade(1, 'SELL', 20, 500),
    ]);

    expect(holding?.quantity).toBe(20);
    expect(holding?.costBasis.dividedBy(holding.quantity).toNumber()).toBe(175);
  });

  it('starts a fresh cost basis after the position is closed', () => {
    expect(
      summarize([trade(1, 'BUY', 10, 100), trade(1, 'SELL', 10, 120), trade(1, 'BUY', 5, 300)]),
    ).toEqual([{ instrumentId: 1, quantity: 5, costBasis: 1_500 }]);
  });

  it('covers an oversold position before carrying cost', () => {
    expect(
      summarize([trade(1, 'BUY', 20, 100), trade(1, 'SELL', 30, 100), trade(1, 'BUY', 15, 200)]),
    ).toEqual([{ instrumentId: 1, quantity: 5, costBasis: 1_000 }]);
  });
});

describe('valueHolding', () => {
  const pamp = { instrumentId: 47, quantity: 40, costBasis: new Decimal(37_200) };

  it('values at the last close with total and daily returns', () => {
    const valuation = valueHolding(pamp, {
      close: new Decimal('925.85'),
      previousClose: new Decimal('921.80'),
    });

    expect(round2(valuation.averageCost)).toBe(930);
    expect(round2(valuation.marketValue)).toBe(37_034);
    expect(valuation.totalReturnPercent && round2(valuation.totalReturnPercent)).toBe(-0.45);
    expect(valuation.dailyReturnPercent && round2(valuation.dailyReturnPercent)).toBe(0.44);
  });

  it('values at cost with unknown returns when there is no market price', () => {
    const valuation = valueHolding(pamp, undefined);

    expect(valuation.lastPrice).toBeNull();
    expect(valuation.marketValue.toNumber()).toBe(37_200);
    expect(valuation.totalReturnPercent).toBeNull();
    expect(valuation.dailyReturnPercent).toBeNull();
  });
});
