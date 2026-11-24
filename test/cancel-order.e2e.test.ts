import { describe, expect, it } from 'vitest';
import { handler as cancelOrderHandler } from '@/functions/cancel-order/lambda';
import type { Portfolio } from '@/functions/get-portfolio/handler';
import { handler as getPortfolioHandler } from '@/functions/get-portfolio/lambda';
import { sql } from './helpers/db';
import { bearer, invoke } from './helpers/http';

// Seed orders of user 1: #5 is a NEW LIMIT BUY of 50 LOMA at 710,
// #2 is FILLED and #3 is CANCELLED.
const cancel = (orderId: string, headers = bearer(1)) =>
  invoke(cancelOrderHandler, {
    method: 'POST',
    path: `/orders/${orderId}/cancel`,
    pathParameters: { orderId },
    headers,
  });

const availableCash = async () =>
  (await invoke<Portfolio>(getPortfolioHandler, { path: '/portfolio', headers: bearer(1) })).body
    .availableCash;

const statusOf = async (orderId: number) =>
  (await sql<{ status: string }>('SELECT status FROM orders WHERE id = $1', [orderId]))[0]?.status;

describe('POST /orders/{orderId}/cancel', () => {
  it('cancels a NEW order and releases its reserved cash', async () => {
    const response = await cancel('5');

    expect(response.statusCode).toBe(200);
    expect(response.body).toMatchObject({ id: 5, status: 'CANCELLED', size: 50, price: 710 });
    expect(await availableCash()).toBe(663_000); // 627,500 + 50 x 710
  });

  it.each([
    ['2', 'FILLED'],
    ['3', 'CANCELLED'],
  ])('refuses to cancel order %s (%s)', async (orderId, status) => {
    const response = await cancel(orderId);

    expect(response).toEqual({
      statusCode: 409,
      body: {
        error: { message: `Order ${orderId} is ${status}; only NEW orders can be cancelled` },
      },
    });
  });

  it('returns 404 for an unknown order', async () => {
    expect((await cancel('999')).statusCode).toBe(404);
  });

  it('rejects a non-numeric order id', async () => {
    expect(await cancel('abc')).toEqual({
      statusCode: 400,
      body: {
        error: {
          message: 'Invalid request',
          details: [{ path: 'pathParameters.orderId', message: 'must be a positive integer' }],
        },
      },
    });
  });

  it("answers another user's order as not found, and leaves it NEW", async () => {
    expect(await cancel('5', bearer(2))).toEqual({
      statusCode: 404,
      body: { error: { message: 'Order 5 not found' } },
    });
    expect(await statusOf(5)).toBe('NEW');
  });

  it('returns 401 without an Authorization header, and leaves the order NEW', async () => {
    expect((await cancel('5', {})).statusCode).toBe(401);
    expect(await statusOf(5)).toBe('NEW');
  });
});
