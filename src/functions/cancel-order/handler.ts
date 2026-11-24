import { createError } from '@middy/util';
import type { BeginTransaction } from '@/db/data-source';
import type { lockOrder, updateOrderStatus } from '@/db/repositories/order.repository';
import { canCancel } from '@/domain/order';
import type { CallerEvent } from '@/lib/auth';
import { type OrderResponse, toOrderResponse } from '@/lib/order-response';
import { json } from '@/lib/response';
import type { requestSchemas } from './schema';

/** What the handler takes from the Lambda context; lambda.ts injects it with contextInjector. */
export type Dependencies = {
  beginTransaction: BeginTransaction;
  lockOrder: typeof lockOrder;
  updateOrderStatus: typeof updateOrderStatus;
};

/** Cancels one of the caller's orders; only NEW (open LIMIT) orders can be cancelled. */
const handler = async (event: CallerEvent<typeof requestSchemas>, context: Dependencies) => {
  const { beginTransaction, lockOrder, updateOrderStatus } = context;
  const { userId } = event.caller;
  const { orderId } = event.pathParameters;

  const tx = await beginTransaction();
  try {
    // Looked up among the user's orders only: another user's order is as not
    // found as a missing one, so order ids don't reveal other users' orders.
    const order = await lockOrder(tx.manager, userId, orderId);
    if (!order) {
      throw createError(404, `Order ${orderId} not found`);
    }
    if (!canCancel(order)) {
      throw createError(
        409,
        `Order ${orderId} is ${order.status}; only NEW orders can be cancelled`,
      );
    }

    await updateOrderStatus(tx.manager, order.id, 'CANCELLED');
    await tx.commit();

    const cancelled: OrderResponse = toOrderResponse({ ...order, status: 'CANCELLED' });
    return json(200, cancelled);
  } catch (error) {
    await tx.rollback();
    throw error;
  } finally {
    await tx.release();
  }
};

export default handler;
