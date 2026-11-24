import type Decimal from 'decimal.js';

/** Latest prices of an instrument, from marketdata. */
export type MarketPrice = {
  close: Decimal;
  previousClose: Decimal | null;
};

/** Percentage change between two values; null when the starting value is zero. */
export const percentChange = (from: Decimal, to: Decimal): Decimal | null =>
  from.isZero() ? null : to.minus(from).dividedBy(from).times(100);

/** Last close vs previous close. */
export const dailyReturnPercent = (price: MarketPrice): Decimal | null =>
  price.previousClose ? percentChange(price.previousClose, price.close) : null;
