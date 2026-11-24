import { createError } from '@middy/util';
import type { BeginTransaction } from '@/db/data-source';
import { MAX_ORDER_SIZE } from '@/db/limits';
import type { getCashBalance, getShareBalance } from '@/db/repositories/balance.repository';
import type { findInstrumentById } from '@/db/repositories/instrument.repository';
import type { getLatestPrice } from '@/db/repositories/market-data.repository';
import type { insertOrder } from '@/db/repositories/order.repository';
import type { lockUser } from '@/db/repositories/user.repository';
import { isTradable } from '@/domain/instrument';
import { evaluateOrder, type RejectionReason, resolveSize } from '@/domain/order';
import type { CallerEvent } from '@/lib/auth';
import { type OrderResponse, toOrderResponse } from '@/lib/order-response';
import { json } from '@/lib/response';
import type { requestSchemas } from './schema';

export type CreateOrderResponse = OrderResponse & {
  /** Why the order was REJECTED; returned in the response only, not stored. */
  rejectionReason: RejectionReason | null;
};

/** What the handler takes from the Lambda context; lambda.ts injects it with contextInjector. */
export type Dependencies = {
  beginTransaction: BeginTransaction;
  lockUser: typeof lockUser;
  findInstrumentById: typeof findInstrumentById;
  getLatestPrice: typeof getLatestPrice;
  getCashBalance: typeof getCashBalance;
  getShareBalance: typeof getShareBalance;
  insertOrder: typeof insertOrder;
};

/**
 * Sends a BUY/SELL order for the caller. MARKET orders execute at the last close and
 * are FILLED; LIMIT orders are stored as NEW at the requested price. Orders that
 * exceed the user's available pesos or shares are stored as REJECTED.
 */
const handler = async (event: CallerEvent<typeof requestSchemas>, context: Dependencies) => {
  const {
    beginTransaction,
    lockUser,
    findInstrumentById,
    getLatestPrice,
    getCashBalance,
    getShareBalance,
    insertOrder,
  } = context;
  const { userId } = event.caller;
  const input = event.body;

  const tx = await beginTransaction();
  try {
    // Concurrent orders from the same user wait here until this one commits, so
    // two orders can't spend the same pesos or shares.
    const user = await lockUser(tx.manager, userId);
    if (!user) {
      throw createError(404, `User ${userId} not found`);
    }

    const instrument = await findInstrumentById(tx.manager, input.instrumentId);
    if (!instrument) {
      throw createError(404, `Instrument ${input.instrumentId} not found`);
    }
    if (!isTradable(instrument)) {
      throw createError(400, `${instrument.ticker} is a currency and can't be bought or sold`);
    }

    const price =
      input.type === 'LIMIT'
        ? input.price
        : ((await getLatestPrice(tx.manager, instrument.id))?.close ?? null);

    const size = resolveSize(input.quantity, price);
    if (size > MAX_ORDER_SIZE) {
      throw createError(400, `amount buys more than the maximum of ${MAX_ORDER_SIZE} shares`);
    }

    const common = { type: input.type, price, size };
    const outcome = evaluateOrder(
      input.side === 'BUY'
        ? {
            ...common,
            side: 'BUY',
            availableCash: (await getCashBalance(tx.manager, user.id)).available,
          }
        : {
            ...common,
            side: 'SELL',
            availableShares: (await getShareBalance(tx.manager, user.id, instrument.id)).available,
          },
    );

    const order = await insertOrder(tx.manager, {
      userId: user.id,
      instrumentId: instrument.id,
      side: input.side,
      type: input.type,
      size,
      price,
      status: outcome.status,
    });

    await tx.commit();

    const created: CreateOrderResponse = {
      ...toOrderResponse(order),
      rejectionReason: outcome.rejectionReason,
    };
    // A REJECTED order is still created and stored, so it's a 201 too: check `status`.
    return json(201, created);
  } catch (error) {
    await tx.rollback();
    throw error;
  } finally {
    await tx.release();
  }
};

export default handler;
