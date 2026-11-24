import Decimal from 'decimal.js';
import type { EntityManager } from 'typeorm';
import { describe, expect, it, vi } from 'vitest';
import { httpEvent, parseResponse } from '@test/helpers/http';
import { fakeTransaction } from '@test/helpers/transaction';
import type { Instrument } from '@/db/entities/instrument';
import handler, { type Dependencies } from './handler';
import { requestSchemas } from './schema';

// The repositories are fakes, so nothing uses the transaction's manager.
const manager = {} as EntityManager;

const PAMP: Instrument = { id: 47, ticker: 'PAMP', name: 'Pampa Holding S.A.', type: 'ACCIONES' };
const ARS: Instrument = { id: 66, ticker: 'ARS', name: 'PESOS', type: 'MONEDA' };

/**
 * The handler's context, with fakes for the database: 100,000 pesos and 40 PAMP
 * available, PAMP last closed at 925.85.
 */
const context = (overrides: Partial<Dependencies> = {}): Dependencies => ({
  beginTransaction: async () => fakeTransaction(manager),
  lockUser: async (_manager, id) => ({ id, email: null, accountNumber: '10001' }),
  findInstrumentById: async (_manager, id) => [PAMP, ARS].find((i) => i.id === id) ?? null,
  getLatestPrice: async () => ({ close: new Decimal('925.85'), previousClose: null }),
  getCashBalance: async () => ({
    balance: new Decimal(100_000),
    reserved: new Decimal(0),
    available: new Decimal(100_000),
  }),
  getShareBalance: async () => ({ held: 40, reserved: 0, available: 40 }),
  insertOrder: async (_manager, order) => ({
    ...order,
    id: 12,
    datetime: new Date('2026-11-24T13:00:00Z'),
  }),
  ...overrides,
});

/** POST /orders from user 1, as the Middy chain leaves it: caller identified, body parsed. */
const event = (body: unknown) => ({
  ...httpEvent({ method: 'POST', path: '/orders' }),
  caller: { userId: 1 },
  body: requestSchemas.body.parse(body),
});

const send = async (body: unknown, overrides?: Partial<Dependencies>) =>
  parseResponse(await handler(event(body), context(overrides)));

const marketBuy = { instrumentId: PAMP.id, side: 'BUY', type: 'MARKET', size: 10 };

describe('create-order handler', () => {
  it("fills a MARKET order at the last close, as the caller's, and responds 201", async () => {
    expect(await send(marketBuy)).toEqual({
      statusCode: 201,
      body: {
        id: 12,
        userId: 1,
        instrumentId: 47,
        side: 'BUY',
        type: 'MARKET',
        size: 10,
        price: 925.85,
        status: 'FILLED',
        datetime: '2026-11-24T13:00:00.000Z',
        rejectionReason: null,
      },
    });
  });

  it('commits the order it stores', async () => {
    const tx = fakeTransaction(manager);

    await send(marketBuy, { beginTransaction: async () => tx });

    expect(tx.commit).toHaveBeenCalledOnce();
    expect(tx.rollback).not.toHaveBeenCalled();
    expect(tx.release).toHaveBeenCalledOnce();
  });

  it('leaves a LIMIT order NEW at its own price', async () => {
    const { body } = await send({ ...marketBuy, type: 'LIMIT', price: 900 });

    expect(body).toMatchObject({ type: 'LIMIT', price: 900, status: 'NEW' });
  });

  it('buys the whole shares an amount of pesos pays for', async () => {
    const { size: _size, ...withoutSize } = marketBuy;

    // 10,000 / 925.85 = 10.8
    expect((await send({ ...withoutSize, amount: 10_000 })).body).toMatchObject({ size: 10 });
  });

  it('stores an order beyond the available pesos as REJECTED, and still responds 201', async () => {
    // 200 x 925.85 = 185,170
    expect(await send({ ...marketBuy, size: 200 })).toMatchObject({
      statusCode: 201,
      body: { status: 'REJECTED', rejectionReason: 'INSUFFICIENT_FUNDS' },
    });
  });

  it("checks a SELL against the caller's available shares of the instrument", async () => {
    const getShareBalance = vi.fn<Dependencies['getShareBalance']>(async () => ({
      held: 40,
      reserved: 0,
      available: 40,
    }));

    const { body } = await send({ ...marketBuy, side: 'SELL', size: 41 }, { getShareBalance });

    expect(body).toMatchObject({ status: 'REJECTED', rejectionReason: 'INSUFFICIENT_SHARES' });
    expect(getShareBalance).toHaveBeenCalledWith(manager, 1, 47);
  });

  it.each<[string, unknown, Partial<Dependencies>, number, string]>([
    ['an unknown user', marketBuy, { lockUser: async () => null }, 404, 'User 1 not found'],
    [
      'an unknown instrument',
      { ...marketBuy, instrumentId: 999 },
      {},
      404,
      'Instrument 999 not found',
    ],
    [
      'the ARS currency',
      { ...marketBuy, instrumentId: ARS.id },
      {},
      400,
      "ARS is a currency and can't be bought or sold",
    ],
    [
      'an amount that buys more shares than orders.size holds',
      { instrumentId: PAMP.id, side: 'BUY', type: 'LIMIT', price: 0.01, amount: 30_000_000 },
      {},
      400,
      'amount buys more than the maximum of 2147483647 shares',
    ],
  ])('fails for %s, without storing an order', async (_case, body, overrides, status, message) => {
    const insertOrder = vi.fn<Dependencies['insertOrder']>();
    const tx = fakeTransaction(manager);

    await expect(
      handler(
        event(body),
        context({ ...overrides, beginTransaction: async () => tx, insertOrder }),
      ),
    ).rejects.toMatchObject({ statusCode: status, message });
    expect(insertOrder).not.toHaveBeenCalled();
    expect(tx.commit).not.toHaveBeenCalled();
    expect(tx.rollback).toHaveBeenCalledOnce();
    expect(tx.release).toHaveBeenCalledOnce();
  });
});
