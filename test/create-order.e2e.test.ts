import { setTimeout } from 'node:timers/promises';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { beginTransaction } from '@/db/data-source';
import type { CreateOrderResponse } from '@/functions/create-order/handler';
import { handler as createOrderHandler } from '@/functions/create-order/lambda';
import type { Portfolio } from '@/functions/get-portfolio/handler';
import { handler as getPortfolioHandler } from '@/functions/get-portfolio/lambda';
import { deposit, sql } from './helpers/db';
import { bearer, invoke } from './helpers/http';

// Seed facts used below (user 1): cash 753,000, available 627,500 (NEW LIMIT buys
// reserve 125,500), 40 PAMP (id 47, last close 925.85) and 500 METR (id 54).
const PAMP = 47;
const PGR = 3; // no market data
const ARS = 66;

/** Sends an order as the given user (user 1 unless said otherwise). */
const sendOrder = (body: unknown, userId = 1) =>
  invoke<CreateOrderResponse>(createOrderHandler, {
    method: 'POST',
    path: '/orders',
    headers: bearer(userId),
    body,
  });

const portfolio = async (userId: number) =>
  (await invoke<Portfolio>(getPortfolioHandler, { path: '/portfolio', headers: bearer(userId) }))
    .body;

const storedOrder = async (id: number) =>
  (await sql('SELECT size, price, status FROM orders WHERE id = $1', [id]))[0];

afterEach(() => {
  vi.restoreAllMocks();
});

describe('POST /orders', () => {
  describe('MARKET orders', () => {
    it('fills a BUY by size at the last close and debits the cash', async () => {
      const response = await sendOrder({
        instrumentId: PAMP,
        side: 'BUY',
        type: 'MARKET',
        size: 10,
      });

      expect(response.statusCode).toBe(201);
      expect(response.body).toEqual({
        id: 12,
        userId: 1,
        instrumentId: PAMP,
        side: 'BUY',
        type: 'MARKET',
        size: 10,
        price: 925.85,
        status: 'FILLED',
        datetime: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/),
        rejectionReason: null,
      });

      const after = await portfolio(1);
      expect(after.cashBalance).toBe(743_741.5); // 753,000 - 10 x 925.85
      expect(after.positions.find((p) => p.ticker === 'PAMP')?.quantity).toBe(50);
    });

    it('turns a peso amount into the most whole shares it buys', async () => {
      const response = await sendOrder({
        instrumentId: PAMP,
        side: 'BUY',
        type: 'MARKET',
        amount: 10_000,
      });

      // 10,000 / 925.85 = 10.8 -> 10 shares
      expect(response.body).toMatchObject({ size: 10, price: 925.85, status: 'FILLED' });
    });

    it('fills a SELL of held shares and credits the proceeds', async () => {
      const response = await sendOrder({
        instrumentId: PAMP,
        side: 'SELL',
        type: 'MARKET',
        size: 40,
      });

      expect(response.body).toMatchObject({ status: 'FILLED', rejectionReason: null });
      const after = await portfolio(1);
      expect(after.cashBalance).toBe(790_034); // 753,000 + 40 x 925.85
      expect(after.positions.map((p) => p.ticker)).toEqual(['METR']);
    });
  });

  describe('LIMIT orders', () => {
    it('stays NEW at the requested price and reserves the cash', async () => {
      const response = await sendOrder({
        instrumentId: PAMP,
        side: 'BUY',
        type: 'LIMIT',
        price: 900,
        size: 100,
      });

      expect(response.statusCode).toBe(201);
      expect(response.body).toMatchObject({ price: 900, size: 100, status: 'NEW' });

      const after = await portfolio(1);
      expect(after.cashBalance).toBe(753_000);
      expect(after.availableCash).toBe(537_500); // 627,500 - 100 x 900
    });

    it('sizes an amount with the limit price', async () => {
      const response = await sendOrder({
        instrumentId: PAMP,
        side: 'BUY',
        type: 'LIMIT',
        price: 800,
        amount: 10_000,
      });

      expect(response.body).toMatchObject({ size: 12, price: 800, status: 'NEW' });
    });

    it('reserves shares of open SELL orders', async () => {
      const open = await sendOrder({
        instrumentId: PAMP,
        side: 'SELL',
        type: 'LIMIT',
        price: 1_000,
        size: 30,
      });
      const tooMany = await sendOrder({
        instrumentId: PAMP,
        side: 'SELL',
        type: 'MARKET',
        size: 20,
      });

      expect(open.body.status).toBe('NEW');
      expect(tooMany.body).toMatchObject({
        status: 'REJECTED',
        rejectionReason: 'INSUFFICIENT_SHARES', // only 40 - 30 = 10 are free
      });
    });
  });

  describe('rejections (stored with status REJECTED)', () => {
    it('rejects a BUY above the available cash, even if the balance covers it', async () => {
      // 700 x 925.85 = 648,095: below the 753,000 balance, above the 627,500 available.
      const response = await sendOrder({
        instrumentId: PAMP,
        side: 'BUY',
        type: 'MARKET',
        size: 700,
      });

      expect(response.statusCode).toBe(201);
      expect(response.body).toMatchObject({
        status: 'REJECTED',
        rejectionReason: 'INSUFFICIENT_FUNDS',
      });
      expect(await storedOrder(response.body.id)).toEqual({
        size: 700,
        price: '925.85',
        status: 'REJECTED',
      });
      expect((await portfolio(1)).cashBalance).toBe(753_000);
    });

    it('rejects a SELL of more shares than held', async () => {
      const response = await sendOrder({
        instrumentId: PAMP,
        side: 'SELL',
        type: 'MARKET',
        size: 41,
      });

      expect(response.body).toMatchObject({
        status: 'REJECTED',
        rejectionReason: 'INSUFFICIENT_SHARES',
      });
    });

    it('rejects an amount that does not buy a single share', async () => {
      const response = await sendOrder({
        instrumentId: PAMP,
        side: 'BUY',
        type: 'MARKET',
        amount: 500,
      });

      expect(response.body).toMatchObject({
        size: 0,
        status: 'REJECTED',
        rejectionReason: 'AMOUNT_TOO_LOW',
      });
    });

    it('rejects a MARKET order for an instrument without market data', async () => {
      const response = await sendOrder({
        instrumentId: PGR,
        side: 'BUY',
        type: 'MARKET',
        size: 1,
      });

      expect(response.body).toMatchObject({
        price: null,
        status: 'REJECTED',
        rejectionReason: 'NO_MARKET_PRICE',
      });
    });
  });

  it('serializes concurrent orders so they cannot spend the same pesos', async () => {
    await deposit(2, 100_000);
    // 65 x 925.85 = 60,180.25 each: one fits in 100,000, both don't.
    const order = { instrumentId: PAMP, side: 'BUY', type: 'MARKET', size: 65 };
    // Open both pool connections first: otherwise the second transaction is still
    // connecting when the first commits, and the two never overlap.
    await Promise.all([sql('SELECT pg_sleep(0.05)'), sql('SELECT pg_sleep(0.05)')]);

    const responses = await Promise.all([sendOrder(order, 2), sendOrder(order, 2)]);

    expect(responses.map((r) => r.body.status).sort()).toEqual(['FILLED', 'REJECTED']);
    expect((await portfolio(2)).cashBalance).toBe(39_819.75);
  });

  it("fails after lock_timeout instead of waiting forever for another transaction's lock on the user", async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    await deposit(2, 100_000);
    // Holds user 2's row lock, like an order stuck mid-transaction.
    const stuck = await beginTransaction();
    try {
      await stuck.manager.query('SELECT id FROM users WHERE id = 2 FOR UPDATE');

      const response = await sendOrder(
        { instrumentId: PAMP, side: 'BUY', type: 'MARKET', size: 10 },
        2,
      );

      expect(response).toEqual({
        statusCode: 500,
        body: { error: { message: 'Internal Server Error' } },
      });
      expect(consoleError).toHaveBeenCalledWith(
        'Unhandled error',
        expect.objectContaining({ message: 'canceling statement due to lock timeout' }),
      );
    } finally {
      await stuck.rollback();
      await stuck.release();
    }
    expect(await sql("SELECT id FROM orders WHERE userid = 2 AND side = 'BUY'")).toEqual([]);
  });

  it('recovers when Postgres ends a transaction left idle, as a frozen Lambda leaves it', async () => {
    await deposit(2, 100_000);
    // Locks user 2 and goes silent past idle_in_transaction_session_timeout (5 s).
    const frozen = await beginTransaction();
    await frozen.manager.query('SELECT id FROM users WHERE id = 2 FOR UPDATE');
    await setTimeout(5_500);

    // Postgres ended that session, so its lock is free again.
    const response = await sendOrder(
      { instrumentId: PAMP, side: 'BUY', type: 'MARKET', size: 10 },
      2,
    );

    expect(response.body.status).toBe('FILLED');
    // What the frozen handler's catch and finally do once the Lambda thaws. TypeORM
    // already handed the broken connection back to the pool, to be discarded. The
    // rollback fails, and logs it instead of hiding the error the catch rethrows.
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    await frozen.rollback();
    await frozen.release();
    expect(consoleError).toHaveBeenCalledWith('Rollback failed', expect.any(Error));
  });

  it('fails instead of leaving a FILLED trade without a price out of the available cash', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    await deposit(2, 100_000);
    // Without its price this purchase would add nothing to the SUM, leaving the
    // whole deposit available to spend again.
    await sql(
      `INSERT INTO orders (instrumentid, userid, size, price, type, side, status, datetime)
       VALUES ($1, 2, 100, NULL, 'MARKET', 'BUY', 'FILLED', now() AT TIME ZONE 'UTC')`,
      [PAMP],
    );

    const response = await sendOrder(
      { instrumentId: PAMP, side: 'BUY', type: 'MARKET', size: 10 },
      2,
    );

    expect(response).toEqual({
      statusCode: 500,
      body: { error: { message: 'Internal Server Error' } },
    });
    expect(consoleError).toHaveBeenCalledWith(
      'Unhandled error',
      expect.objectContaining({ message: 'FILLED order 13 has no price' }),
    );
    expect(await sql('SELECT id FROM orders WHERE id > 13')).toEqual([]);
  });

  describe('invalid requests (400, nothing stored)', () => {
    const valid = { instrumentId: PAMP, side: 'BUY', type: 'MARKET', size: 1 };
    const { size: _size, ...withoutSize } = valid;

    const oneOf = 'send exactly one of size (shares) or amount (pesos)';
    const anyMessage = expect.any(String);

    it.each([
      [
        'a LIMIT without price',
        { ...valid, type: 'LIMIT' },
        'body.price',
        'is required for LIMIT orders',
      ],
      ['a MARKET with price', { ...valid, price: 900 }, 'body', 'Unrecognized key: "price"'],
      ['both size and amount', { ...valid, amount: 1_000 }, 'body', oneOf],
      ['neither size nor amount', withoutSize, 'body', oneOf],
      ['a fractional size', { ...valid, size: 1.5 }, 'body.size', anyMessage],
      ['a non-positive size', { ...valid, size: 0 }, 'body.size', anyMessage],
      [
        'a 3-decimal price',
        { ...valid, type: 'LIMIT', price: 10.123 },
        'body.price',
        'must have at most 2 decimals',
      ],
      ['a transfer side', { ...valid, side: 'CASH_IN' }, 'body.side', anyMessage],
      ['an unknown type', { ...valid, type: 'STOP' }, 'body.type', 'type must be MARKET or LIMIT'],
      // The user comes from the Authorization header only.
      ['a userId in the body', { ...valid, userId: 2 }, 'body', 'Unrecognized key: "userId"'],
    ])('rejects %s', async (_case, body, path, message) => {
      const response = await sendOrder(body);

      expect(response).toEqual({
        statusCode: 400,
        body: { error: { message: 'Invalid request', details: [{ path, message }] } },
      });
      expect(await sql('SELECT id FROM orders WHERE id > 11')).toEqual([]);
    });

    it('rejects trading the ARS currency', async () => {
      const response = await sendOrder({ ...valid, instrumentId: ARS });

      expect(response).toEqual({
        statusCode: 400,
        body: { error: { message: "ARS is a currency and can't be bought or sold" } },
      });
    });

    it('rejects malformed JSON and non-JSON bodies', async () => {
      const malformed = await invoke(createOrderHandler, {
        method: 'POST',
        path: '/orders',
        headers: bearer(1),
        body: '{"instrumentId": 47,',
      });
      const notJson = await invoke(createOrderHandler, {
        method: 'POST',
        path: '/orders',
        headers: { ...bearer(1), 'content-type': 'application/x-www-form-urlencoded' },
        body: 'instrumentId=47',
      });

      expect(malformed.statusCode).toBe(422);
      expect(notJson.statusCode).toBe(415);
    });
  });

  it('returns 401 without an Authorization header, and stores nothing', async () => {
    const response = await invoke(createOrderHandler, {
      method: 'POST',
      path: '/orders',
      body: { instrumentId: PAMP, side: 'BUY', type: 'MARKET', size: 1 },
    });

    expect(response).toEqual({
      statusCode: 401,
      body: {
        error: { message: 'Missing or invalid Authorization header: expected Bearer <userId>' },
      },
    });
    expect(await sql('SELECT id FROM orders WHERE id > 11')).toEqual([]);
  });

  it('checks the Authorization header before the body', async () => {
    const response = await invoke(createOrderHandler, {
      method: 'POST',
      path: '/orders',
      body: {},
    });

    expect(response.statusCode).toBe(401);
  });

  it('returns 404 for an unknown user or instrument', async () => {
    const valid = { instrumentId: PAMP, side: 'BUY', type: 'MARKET', size: 1 };

    expect(await sendOrder(valid, 999)).toEqual({
      statusCode: 404,
      body: { error: { message: 'User 999 not found' } },
    });
    expect(await sendOrder({ ...valid, instrumentId: 999 })).toEqual({
      statusCode: 404,
      body: { error: { message: 'Instrument 999 not found' } },
    });
  });
});
