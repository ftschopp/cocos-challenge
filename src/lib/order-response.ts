import type { Order } from '@/db/entities/order';
import type { OrderSide, OrderStatus, OrderType } from '@/domain/order';
import { round2OrNull } from './money';

/** An order as POST /orders and POST /orders/{orderId}/cancel return it. */
export type OrderResponse = {
  id: number;
  userId: number;
  instrumentId: number;
  side: OrderSide;
  type: OrderType;
  size: number;
  price: number | null;
  status: OrderStatus;
  datetime: string;
};

export const toOrderResponse = (order: Order): OrderResponse => ({
  id: order.id,
  userId: order.userId,
  instrumentId: order.instrumentId,
  side: order.side,
  type: order.type,
  size: order.size,
  price: round2OrNull(order.price),
  status: order.status,
  datetime: order.datetime.toISOString(),
});
