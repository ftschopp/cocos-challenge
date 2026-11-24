import Decimal from 'decimal.js';
import type { EntityManager } from 'typeorm';
import { describe, expect, it, vi } from 'vitest';
import { httpEvent, parseResponse } from '@test/helpers/http';
import { fakeTransaction } from '@test/helpers/transaction';
import type { Order } from '@/db/entities/order';
import handler, { type Dependencies } from './handler';
import { requestSchemas } from './schema';

// The repositories are fakes, so nothing uses the transaction's manager.
const manager = {} as EntityManager;

/** A NEW LIMIT BUY of user 1. */
const order: Order = {
  id: 5,
  userId: 1,
  instrumentId: 45,
  side: 'BUY',
  type: 'LIMIT',
  size: 50,
  price: new Decimal(710),
  status: 'NEW',
  datetime: new Date('2023-07-12T15:14:20Z'),
};

/** The handler's context, with fakes for the database. */
const context = (overrides: Partial<Dependencies> = {}): Dependencies => ({
  beginTransaction: async () => fakeTransaction(manager),
  lockOrder: async () => order,
  updateOrderStatus: async () => {},
  ...overrides,
});

/** The cancel request from user 1, as the Middy chain leaves it: caller identified, path parsed. */
const event = (orderId: string) => ({
  ...httpEvent({ method: 'POST', path: `/orders/${orderId}/cancel` }),
  caller: { userId: 1 },
  pathParameters: requestSchemas.pathParameters.parse({ orderId }),
});

describe('cancel-order handler', () => {
  it("cancels a NEW order of the caller's and responds 200", async () => {
    const lockOrder = vi.fn<Dependencies['lockOrder']>(async () => order);
    const updateOrderStatus = vi.fn<Dependencies['updateOrderStatus']>(async () => {});
    const tx = fakeTransaction(manager);

    const response = await handler(
      event('5'),
      context({ beginTransaction: async () => tx, lockOrder, updateOrderStatus }),
    );

    expect(parseResponse(response)).toEqual({
      statusCode: 200,
      body: {
        id: 5,
        userId: 1,
        instrumentId: 45,
        side: 'BUY',
        type: 'LIMIT',
        size: 50,
        price: 710,
        status: 'CANCELLED',
        datetime: '2023-07-12T15:14:20.000Z',
      },
    });
    // Looked up among the caller's orders only.
    expect(lockOrder).toHaveBeenCalledWith(manager, 1, 5);
    expect(updateOrderStatus).toHaveBeenCalledWith(manager, 5, 'CANCELLED');
    expect(tx.commit).toHaveBeenCalledOnce();
    expect(tx.rollback).not.toHaveBeenCalled();
    expect(tx.release).toHaveBeenCalledOnce();
  });

  it.each<[string, Order | null, number, string]>([
    ['a missing order', null, 404, 'Order 5 not found'],
    [
      'a FILLED order',
      { ...order, status: 'FILLED' },
      409,
      'Order 5 is FILLED; only NEW orders can be cancelled',
    ],
  ])('refuses %s, without updating it, rolling back', async (_case, found, status, message) => {
    const updateOrderStatus = vi.fn<Dependencies['updateOrderStatus']>();
    const tx = fakeTransaction(manager);

    await expect(
      handler(
        event('5'),
        context({
          beginTransaction: async () => tx,
          lockOrder: async () => found,
          updateOrderStatus,
        }),
      ),
    ).rejects.toMatchObject({ statusCode: status, message });
    expect(updateOrderStatus).not.toHaveBeenCalled();
    expect(tx.commit).not.toHaveBeenCalled();
    expect(tx.rollback).toHaveBeenCalledOnce();
    expect(tx.release).toHaveBeenCalledOnce();
  });
});
