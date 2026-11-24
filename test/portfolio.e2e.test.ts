import { afterEach, describe, expect, it, vi } from 'vitest';
import { handler } from '@/functions/get-portfolio/lambda';
import { sql } from './helpers/db';
import { bearer, invoke } from './helpers/http';

afterEach(() => {
  vi.restoreAllMocks();
});

const getPortfolio = (userId: string) =>
  invoke(handler, { path: '/portfolio', headers: bearer(userId) });

describe('GET /portfolio', () => {
  it("returns user 1's account value, cash and positions from the seed", async () => {
    const response = await getPortfolio('1');

    expect(response.statusCode).toBe(200);
    expect(response.body).toEqual({
      userId: 1,
      accountNumber: '10001',
      totalAccountValue: 904_784,
      cashBalance: 753_000,
      // NEW LIMIT buys reserve 50 x 710 + 60 x 1500 = 125,500.
      availableCash: 627_500,
      // BMA (bought 20, sold 30 in the seed) is oversold and therefore hidden.
      positions: [
        {
          instrumentId: 54,
          ticker: 'METR',
          name: 'MetroGAS S.A.',
          quantity: 500,
          lastPrice: 229.5,
          averageCost: 250,
          marketValue: 114_750,
          totalReturnPercent: -8.2,
          dailyReturnPercent: -1.08,
        },
        {
          instrumentId: 47,
          ticker: 'PAMP',
          name: 'Pampa Holding S.A.',
          quantity: 40,
          lastPrice: 925.85,
          averageCost: 930,
          marketValue: 37_034,
          totalReturnPercent: -0.45,
          dailyReturnPercent: 0.44,
        },
      ],
    });
  });

  it('returns an empty portfolio for a user without orders', async () => {
    const response = await getPortfolio('2');

    expect(response.statusCode).toBe(200);
    expect(response.body).toEqual({
      userId: 2,
      accountNumber: '10002',
      totalAccountValue: 0,
      cashBalance: 0,
      availableCash: 0,
      positions: [],
    });
  });

  it('returns 404 for an unknown user', async () => {
    const response = await getPortfolio('999');

    expect(response).toEqual({
      statusCode: 404,
      body: { error: { message: 'User 999 not found' } },
    });
  });

  it('returns 401 without an Authorization header', async () => {
    expect(await invoke(handler, { path: '/portfolio' })).toEqual({
      statusCode: 401,
      body: {
        error: { message: 'Missing or invalid Authorization header: expected Bearer <userId>' },
      },
    });
  });

  it('fails instead of valuing a FILLED trade without a price at zero', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    await sql(
      `INSERT INTO orders (instrumentid, userid, size, price, type, side, status, datetime)
       VALUES (47, 2, 10, NULL, 'MARKET', 'BUY', 'FILLED', now() AT TIME ZONE 'UTC')`,
    );

    expect(await getPortfolio('2')).toEqual({
      statusCode: 500,
      body: { error: { message: 'Internal Server Error' } },
    });
    expect(consoleError).toHaveBeenCalledWith(
      'Unhandled error',
      expect.objectContaining({ message: 'FILLED order 12 has no price' }),
    );
  });
});
