import { describe, expect, it } from 'vitest';
import { handler } from '@/functions/search-instruments/lambda';
import type { InstrumentSearchResult } from '@/functions/search-instruments/handler';
import { invoke } from './helpers/http';

const search = (queryStringParameters?: Record<string, string>) =>
  invoke<{ results: InstrumentSearchResult[] }>(handler, {
    path: '/instruments/search',
    queryStringParameters,
  });

const tickers = async (q: string) => (await search({ q })).body.results.map((r) => r.ticker);

describe('GET /instruments/search', () => {
  it('finds an instrument by ticker, with its last price and daily return', async () => {
    const response = await search({ q: 'ggal' });

    expect(response.statusCode).toBe(200);
    expect(response.body.results).toEqual([
      {
        id: 34,
        ticker: 'GGAL',
        name: 'Grupo Financiero Galicia',
        type: 'ACCIONES',
        lastPrice: 885.8,
        dailyReturnPercent: -3.48,
      },
    ]);
  });

  it('finds instruments by name', async () => {
    expect(await tickers('banco')).toEqual(['BBAR', 'BHIP', 'BMA', 'BPAT']);
  });

  it('ignores case and accents', async () => {
    expect(await tickers('ZORRAQUIN')).toEqual(['GARO']); // "Garovaglio Y Zorraquín"
    expect(await tickers('compañia')).toEqual(['INTR']); // "Compañía Introductora..."
    // Hipotecario, Río (Molinos Río de la Plata), Concesionario, Laboratorios
    expect(await tickers('RÍO')).toEqual(['BHIP', 'MOLI', 'OEST', 'RICH']);
  });

  it('requires every term to match the ticker or the name', async () => {
    expect(await tickers('grupo gal')).toEqual(['GGAL']);
    expect(await tickers('ggal galicia')).toEqual(['GGAL']);
  });

  it('ranks the exact ticker first, then ticker prefixes', async () => {
    const results = await tickers('pa');

    expect(results.slice(0, 2)).toEqual(['PAMP', 'PATA']);
    expect(results).toContain('BPAT');
  });

  it('treats LIKE wildcards as plain text and never returns the ARS currency', async () => {
    expect(await tickers('%')).toEqual([]);
    expect(await tickers('pesos')).toEqual([]);
  });

  it('returns null price fields for instruments without market data', async () => {
    const response = await search({ q: 'phoenix' });

    expect(response.body.results).toEqual([
      expect.objectContaining({ ticker: 'PGR', lastPrice: null, dailyReturnPercent: null }),
    ]);
  });

  it('honors the limit', async () => {
    const response = await search({ q: 'a', limit: '3' });

    expect(response.body.results).toHaveLength(3);
  });

  it('rejects a missing query or an invalid limit', async () => {
    const missing = await search();
    const badLimit = await search({ q: 'ggal', limit: '0' });

    expect(missing.statusCode).toBe(400);
    expect(missing.body).toEqual({
      error: {
        message: 'Invalid request',
        details: [{ path: 'queryStringParameters.q', message: 'is required' }],
      },
    });
    expect(badLimit.statusCode).toBe(400);
  });
});
