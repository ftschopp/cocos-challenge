import type { WithManager } from '@/db/data-source';
import type { findInstrumentMatches } from '@/db/repositories/instrument.repository';
import type { getLatestPrices } from '@/db/repositories/market-data.repository';
import type { InstrumentType } from '@/domain/instrument';
import { dailyReturnPercent } from '@/domain/market-price';
import { round2, round2OrNull } from '@/lib/money';
import { json } from '@/lib/response';
import type { ValidatedEvent } from '@/lib/validation';
import type { requestSchemas } from './schema';

export type InstrumentSearchResult = {
  id: number;
  ticker: string;
  name: string;
  type: InstrumentType;
  lastPrice: number | null;
  dailyReturnPercent: number | null;
};

/** What the handler takes from the Lambda context; lambda.ts injects it with contextInjector. */
export type Dependencies = {
  withManager: WithManager;
  findInstrumentMatches: typeof findInstrumentMatches;
  getLatestPrices: typeof getLatestPrices;
};

/** Searches by ticker and/or name: "ggal", "galicia" and "grupo gal" all find GGAL. */
const handler = async (event: ValidatedEvent<typeof requestSchemas>, context: Dependencies) => {
  const { withManager, findInstrumentMatches, getLatestPrices } = context;
  const { q, limit } = event.queryStringParameters;
  const [first = '', ...rest] = q.split(/\s+/).filter(Boolean);

  // Prices come from getLatestPrices, the same "latest price" rule the portfolio uses.
  const { instruments, prices } = await withManager(async (manager) => {
    const instruments = await findInstrumentMatches(manager, [first, ...rest], limit);
    const prices = await getLatestPrices(
      manager,
      instruments.map((instrument) => instrument.id),
    );
    return { instruments, prices };
  });

  const results = instruments.map((instrument): InstrumentSearchResult => {
    const price = prices.get(instrument.id);
    return {
      id: instrument.id,
      ticker: instrument.ticker,
      name: instrument.name,
      type: instrument.type,
      lastPrice: price ? round2(price.close) : null,
      dailyReturnPercent: price ? round2OrNull(dailyReturnPercent(price)) : null,
    };
  });

  return json(200, { results });
};

export default handler;
