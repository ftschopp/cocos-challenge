import { type EntityManager, In } from 'typeorm';
import { type Order, OrderEntity } from '@/db/entities/order';
import type { Trade } from '@/domain/portfolio';

export type NewOrder = Omit<Order, 'id' | 'datetime'>;

/** FILLED BUY/SELL orders in execution order, as input for the portfolio calculator. */
export const findFilledTrades = async (
  manager: EntityManager,
  userId: number,
): Promise<Trade[]> => {
  const orders = await manager.find(OrderEntity, {
    where: { userId, status: 'FILLED', side: In(['BUY', 'SELL']) },
    order: { datetime: 'ASC', id: 'ASC' },
  });

  return orders.map((order) => {
    // An executed trade always has a price; valuing a missing one at 0 would
    // quietly skew the average cost, so this is treated as corrupt data.
    if (order.price === null) {
      throw new Error(`FILLED order ${order.id} has no price`);
    }
    return {
      instrumentId: order.instrumentId,
      side: order.side === 'BUY' ? 'BUY' : 'SELL',
      size: order.size,
      price: order.price,
    };
  });
};

export const insertOrder = async (manager: EntityManager, order: NewOrder): Promise<Order> => {
  const { identifiers } = await manager.insert(OrderEntity, {
    ...order,
    // Postgres writes the timestamp in UTC (see the TIMESTAMP parser in db/data-source.ts).
    datetime: () => "now() AT TIME ZONE 'UTC'",
  });
  return manager.findOneByOrFail(OrderEntity, { id: identifiers[0]?.id as number });
};

/**
 * One of the user's orders, with SELECT ... FOR UPDATE so two cancellations of
 * the same order can't both go through. Another user's order isn't found.
 */
export const lockOrder = (
  manager: EntityManager,
  userId: number,
  id: number,
): Promise<Order | null> =>
  manager.findOne(OrderEntity, { where: { id, userId }, lock: { mode: 'pessimistic_write' } });

export const updateOrderStatus = async (
  manager: EntityManager,
  id: number,
  status: Order['status'],
): Promise<void> => {
  await manager.update(OrderEntity, { id }, { status });
};
