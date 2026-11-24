import Decimal from 'decimal.js';
import type { EntityManager } from 'typeorm';
import { describe, expect, it, vi } from 'vitest';
import { httpEvent, parseResponse } from '@test/helpers/http';
import type { Instrument } from '@/db/entities/instrument';
import handler, { type Dependencies } from './handler';
import { requestSchemas } from './schema';

// The repositories are fakes, so nothing uses the manager.
const manager = {} as EntityManager;

const matches: Instrument[] = [
  { id: 34, ticker: 'GGAL', name: 'Grupo Financiero Galicia', type: 'ACCIONES' },
  { id: 3, ticker: 'PGR', name: 'Phoenix Global Resources', type: 'ACCIONES' },
];

/** The handler's context, with fakes for the database. */
const context = (overrides: Partial<Dependencies> = {}): Dependencies => ({
  withManager: (work) => work(manager),
  findInstrumentMatches: async () => matches,
  // PGR has no market data.
  getLatestPrices: async () =>
    new Map([[34, { close: new Decimal('885.8'), previousClose: new Decimal('917.7') }]]),
  ...overrides,
});

/** A search, as the Middy chain leaves it: the query parsed. */
const event = (query: Record<string, string>) => ({
  ...httpEvent({ path: '/instruments/search' }),
  queryStringParameters: requestSchemas.queryStringParameters.parse(query),
});

describe('search-instruments handler', () => {
  it('finds the instruments that match every term, with their latest price', async () => {
    const findInstrumentMatches = vi.fn<Dependencies['findInstrumentMatches']>(async () => matches);

    const response = await handler(
      event({ q: ' grupo  gal ' }),
      context({ findInstrumentMatches }),
    );

    expect(parseResponse(response)).toEqual({
      statusCode: 200,
      body: {
        results: [
          {
            id: 34,
            ticker: 'GGAL',
            name: 'Grupo Financiero Galicia',
            type: 'ACCIONES',
            lastPrice: 885.8,
            dailyReturnPercent: -3.48,
          },
          {
            id: 3,
            ticker: 'PGR',
            name: 'Phoenix Global Resources',
            type: 'ACCIONES',
            lastPrice: null,
            dailyReturnPercent: null,
          },
        ],
      },
    });
    // The default limit applies.
    expect(findInstrumentMatches).toHaveBeenCalledWith(manager, ['grupo', 'gal'], 20);
  });
});
