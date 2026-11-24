import Decimal from 'decimal.js';
import { z } from 'zod';
import { MAX_ORDER_PRICE, MAX_ORDER_SIZE, PG_INT_MAX } from '@/db/limits';
import { type OrderQuantity, TRADE_SIDES, type TradeSide } from '@/domain/order';

/** A BUY/SELL order as the handler receives it: validated, with money as Decimal. */
export type CreateOrderInput = {
  instrumentId: number;
  side: TradeSide;
  quantity: OrderQuantity;
} & ({ type: 'MARKET' } | { type: 'LIMIT'; price: Decimal });

const id = z.number().int().positive().max(PG_INT_MAX);

const pesos = z
  .number()
  .positive()
  .refine((value) => new Decimal(value).decimalPlaces() <= 2, 'must have at most 2 decimals');

// No userId: the order is the caller's (lib/auth.ts), and the strict objects
// below reject one sent in the body.
const common = {
  instrumentId: id,
  side: z.enum(TRADE_SIDES),
  /** Number of shares. */
  size: z.number().int().positive().max(MAX_ORDER_SIZE).optional(),
  /** Pesos to invest instead of a size: converted to the most whole shares it can buy. */
  amount: pesos.optional(),
};

/** MARKET orders execute at the last close, so they don't accept a price. */
const marketOrder = z.strictObject({ ...common, type: z.literal('MARKET') });

const limitOrder = z.strictObject({
  ...common,
  type: z.literal('LIMIT'),
  price: z
    .number({
      error: (issue) => (issue.input === undefined ? 'is required for LIMIT orders' : undefined),
    })
    .pipe(pesos.max(MAX_ORDER_PRICE)),
});

/**
 * Validates the body and parses it into the handler's input: money becomes
 * Decimal, and the quantity is either a size or an amount, never both.
 */
const bodySchema = z
  .discriminatedUnion('type', [marketOrder, limitOrder], {
    error: 'type must be MARKET or LIMIT',
  })
  .transform((body, ctx): CreateOrderInput => {
    const { size, amount, ...order } = body;
    const quantity =
      size !== undefined && amount === undefined
        ? { size }
        : amount !== undefined && size === undefined
          ? { amount: new Decimal(amount) }
          : undefined;

    if (!quantity) {
      ctx.issues.push({
        code: 'custom',
        message: 'send exactly one of size (shares) or amount (pesos)',
        input: body,
      });
      return z.NEVER;
    }

    return order.type === 'LIMIT'
      ? { ...order, price: new Decimal(order.price), quantity }
      : { ...order, quantity };
  });

export const requestSchemas = { body: bodySchema };
