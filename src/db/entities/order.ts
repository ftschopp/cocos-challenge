import Decimal from 'decimal.js';
import { EntitySchema } from 'typeorm';
import type { OrderSide, OrderStatus, OrderType } from '@/domain/order';

// database.sql declares every column nullable. The data has no NULLs outside
// price, so the other fields are typed as required.
export type Order = {
  id: number;
  instrumentId: number;
  userId: number;
  size: number;
  /** NUMERIC(10, 2), exposed as an exact Decimal; null on a MARKET order without a price. */
  price: Decimal | null;
  type: OrderType;
  side: OrderSide;
  status: OrderStatus;
  datetime: Date;
};

export const OrderEntity = new EntitySchema<Order>({
  name: 'Order',
  tableName: 'orders',
  columns: {
    id: { type: 'int', primary: true, generated: 'increment' },
    instrumentId: { name: 'instrumentid', type: 'int' },
    userId: { name: 'userid', type: 'int' },
    size: { type: 'int' },
    price: {
      type: 'numeric',
      precision: 10,
      scale: 2,
      nullable: true,
      // node-postgres returns NUMERIC as a string to keep it exact.
      transformer: {
        from: (value: string | null) => (value === null ? null : new Decimal(value)),
        to: (value: Decimal | null | undefined) => value?.toFixed(2) ?? value,
      },
    },
    type: { type: 'varchar', length: 10 },
    side: { type: 'varchar', length: 10 },
    status: { type: 'varchar', length: 20 },
    datetime: { type: 'timestamp' },
  },
});
