import type Decimal from 'decimal.js';

/** Rounds half-up to 2 decimals for JSON output; all arithmetic stays in Decimal. */
export const round2 = (value: Decimal): number => value.toDecimalPlaces(2).toNumber();

export const round2OrNull = (value: Decimal | null): number | null =>
  value === null ? null : round2(value);
