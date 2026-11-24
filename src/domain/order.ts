import type Decimal from 'decimal.js';

export type OrderSide = 'BUY' | 'SELL' | 'CASH_IN' | 'CASH_OUT';

/** Sides that trade an instrument; CASH_IN / CASH_OUT are peso transfers. */
export const TRADE_SIDES = ['BUY', 'SELL'] as const satisfies readonly OrderSide[];
export type TradeSide = (typeof TRADE_SIDES)[number];

export type OrderType = 'MARKET' | 'LIMIT';

export type OrderStatus = 'NEW' | 'FILLED' | 'REJECTED' | 'CANCELLED';

export type RejectionReason =
  'AMOUNT_TOO_LOW' | 'NO_MARKET_PRICE' | 'INSUFFICIENT_FUNDS' | 'INSUFFICIENT_SHARES';

/** How much to trade: a number of shares, or pesos to invest in as many whole shares as they buy. */
export type OrderQuantity = { size: number } | { amount: Decimal };

/** Whole shares an amount of pesos buys at a given price; fractions aren't allowed. */
export const sharesForAmount = (amount: Decimal, price: Decimal): number =>
  amount.dividedToIntegerBy(price).toNumber();

/** Shares the order is for. Without a price an amount can't be converted, so it's 0. */
export const resolveSize = (quantity: OrderQuantity, price: Decimal | null): number => {
  if ('size' in quantity) {
    return quantity.size;
  }
  return price === null ? 0 : sharesForAmount(quantity.amount, price);
};

export type OrderCheck = {
  type: OrderType;
  /** Execution price; null when a MARKET order's instrument has no market data. */
  price: Decimal | null;
  size: number;
} & ({ side: 'BUY'; availableCash: Decimal } | { side: 'SELL'; availableShares: number });

export type OrderOutcome =
  | { status: Extract<OrderStatus, 'FILLED' | 'NEW'>; rejectionReason: null }
  | { status: Extract<OrderStatus, 'REJECTED'>; rejectionReason: RejectionReason };

const reject = (rejectionReason: RejectionReason): OrderOutcome => ({
  status: 'REJECTED',
  rejectionReason,
});

export const evaluateOrder = (order: OrderCheck): OrderOutcome => {
  if (order.price === null) {
    return reject('NO_MARKET_PRICE');
  }
  if (order.size < 1) {
    return reject('AMOUNT_TOO_LOW');
  }
  if (order.side === 'BUY' && order.price.times(order.size).greaterThan(order.availableCash)) {
    return reject('INSUFFICIENT_FUNDS');
  }
  if (order.side === 'SELL' && order.size > order.availableShares) {
    return reject('INSUFFICIENT_SHARES');
  }
  // MARKET orders execute right away at the last price; LIMIT orders stay open.
  return { status: order.type === 'MARKET' ? 'FILLED' : 'NEW', rejectionReason: null };
};

/** Only open (NEW) orders can be cancelled. */
export const canCancel = (order: { status: OrderStatus }): boolean => order.status === 'NEW';
