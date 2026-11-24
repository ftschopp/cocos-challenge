import Decimal from 'decimal.js';
import { describe, expect, it } from 'vitest';
import { round2 } from '@/lib/money';
import { dailyReturnPercent } from './market-price';

describe('dailyReturnPercent', () => {
  it('compares the last close with the previous close', () => {
    const change = dailyReturnPercent({
      close: new Decimal('885.80'),
      previousClose: new Decimal('917.75'),
    });

    expect(change && round2(change)).toBe(-3.48);
  });

  it('is unknown without a usable previous close', () => {
    expect(dailyReturnPercent({ close: new Decimal(10), previousClose: null })).toBeNull();
    expect(
      dailyReturnPercent({ close: new Decimal(10), previousClose: new Decimal(0) }),
    ).toBeNull();
  });
});
