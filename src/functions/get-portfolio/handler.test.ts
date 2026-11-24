import Decimal from 'decimal.js';
import type { EntityManager } from 'typeorm';
import { describe, expect, it, vi } from 'vitest';
import { parseResponse } from '@test/helpers/http';
import { fakeTransaction } from '@test/helpers/transaction';
import type { Instrument } from '@/db/entities/instrument';
import handler, { type Dependencies } from './handler';

// The repositories are fakes, so nothing uses the transaction's manager.
const manager = {} as EntityManager;

const instruments: Instrument[] = [
  { id: 1, ticker: 'METR', name: 'MetroGAS S.A.', type: 'ACCIONES' },
  { id: 2, ticker: 'PGR', name: 'Phoenix Global Resources', type: 'ACCIONES' },
];

/**
 * The handler's context, with fakes for the database: 1,000 pesos (800 available),
 * 5 PGR bought at 200 and 10 METR at 100. METR last closed at 110.5, up from 100;
 * PGR has no market data.
 */
const context = (overrides: Partial<Dependencies> = {}): Dependencies => ({
  beginTransaction: async () => fakeTransaction(manager),
  findUserById: async (_manager, id) => ({ id, email: null, accountNumber: '10007' }),
  getCashBalance: async () => ({
    balance: new Decimal(1_000),
    reserved: new Decimal(200),
    available: new Decimal(800),
  }),
  findFilledTrades: async () => [
    { instrumentId: 2, side: 'BUY', size: 5, price: new Decimal(200) },
    { instrumentId: 1, side: 'BUY', size: 10, price: new Decimal(100) },
  ],
  findInstrumentsByIds: async (_manager, ids) => instruments.filter((i) => ids.includes(i.id)),
  getLatestPrices: async () =>
    new Map([[1, { close: new Decimal('110.5'), previousClose: new Decimal(100) }]]),
  ...overrides,
});

/** GET /portfolio from user 7, as the Middy chain leaves it: caller identified. */
const event = { caller: { userId: 7 } };

describe('get-portfolio handler', () => {
  it("values the caller's positions and responds 200", async () => {
    expect(parseResponse(await handler(event, context()))).toEqual({
      statusCode: 200,
      body: {
        userId: 7,
        accountNumber: '10007',
        // 1,000 pesos + 1,105 of METR + 1,000 of PGR (at cost)
        totalAccountValue: 3_105,
        cashBalance: 1_000,
        availableCash: 800,
        positions: [
          {
            instrumentId: 1,
            ticker: 'METR',
            name: 'MetroGAS S.A.',
            quantity: 10,
            lastPrice: 110.5,
            averageCost: 100,
            marketValue: 1_105,
            totalReturnPercent: 10.5,
            dailyReturnPercent: 10.5,
          },
          {
            instrumentId: 2,
            ticker: 'PGR',
            name: 'Phoenix Global Resources',
            quantity: 5,
            lastPrice: null,
            averageCost: 200,
            marketValue: 1_000,
            totalReturnPercent: null,
            dailyReturnPercent: null,
          },
        ],
      },
    });
  });

  it('reads it all from one REPEATABLE READ snapshot', async () => {
    const tx = fakeTransaction(manager);
    const beginTransaction = vi.fn<Dependencies['beginTransaction']>(async () => tx);

    await handler(event, context({ beginTransaction }));

    expect(beginTransaction).toHaveBeenCalledWith('REPEATABLE READ');
    expect(tx.commit).toHaveBeenCalledOnce();
    expect(tx.rollback).not.toHaveBeenCalled();
    expect(tx.release).toHaveBeenCalledOnce();
  });

  it('fails with a 404 for an unknown user, rolling back', async () => {
    const tx = fakeTransaction(manager);

    await expect(
      handler(event, context({ beginTransaction: async () => tx, findUserById: async () => null })),
    ).rejects.toMatchObject({ statusCode: 404, message: 'User 7 not found' });
    expect(tx.commit).not.toHaveBeenCalled();
    expect(tx.rollback).toHaveBeenCalledOnce();
    expect(tx.release).toHaveBeenCalledOnce();
  });
});
