import { createError } from '@middy/util';
import Decimal from 'decimal.js';
import type { BeginTransaction } from '@/db/data-source';
import type { getCashBalance } from '@/db/repositories/balance.repository';
import type { findInstrumentsByIds } from '@/db/repositories/instrument.repository';
import type { getLatestPrices } from '@/db/repositories/market-data.repository';
import type { findFilledTrades } from '@/db/repositories/order.repository';
import type { findUserById } from '@/db/repositories/user.repository';
import {
  computeHoldings,
  type Holding,
  type PositionValuation,
  valueHolding,
} from '@/domain/portfolio';
import type { WithCaller } from '@/lib/auth';
import { round2, round2OrNull } from '@/lib/money';
import { json } from '@/lib/response';

export type PortfolioPosition = {
  instrumentId: number;
  ticker: string;
  name: string;
  quantity: number;
  lastPrice: number | null;
  averageCost: number;
  marketValue: number;
  totalReturnPercent: number | null;
  dailyReturnPercent: number | null;
};

export type Portfolio = {
  userId: number;
  accountNumber: string | null;
  /** Cash balance plus the market value of every position. */
  totalAccountValue: number;
  cashBalance: number;
  /** Pesos available to trade: cash balance minus open BUY orders. */
  availableCash: number;
  positions: PortfolioPosition[];
};

/** What the handler takes from the Lambda context; lambda.ts injects it with contextInjector. */
export type Dependencies = {
  beginTransaction: BeginTransaction;
  findUserById: typeof findUserById;
  getCashBalance: typeof getCashBalance;
  findFilledTrades: typeof findFilledTrades;
  findInstrumentsByIds: typeof findInstrumentsByIds;
  getLatestPrices: typeof getLatestPrices;
};

/** A holding next to what it takes to show it: its instrument and its valuation. */
type ValuedHolding = {
  holding: Holding;
  instrument: { ticker: string; name: string };
  valuation: PositionValuation;
};

const toPosition = ({ holding, instrument, valuation }: ValuedHolding): PortfolioPosition => ({
  instrumentId: holding.instrumentId,
  ticker: instrument.ticker,
  name: instrument.name,
  quantity: holding.quantity,
  lastPrice: round2OrNull(valuation.lastPrice),
  averageCost: round2(valuation.averageCost),
  marketValue: round2(valuation.marketValue),
  totalReturnPercent: round2OrNull(valuation.totalReturnPercent),
  dailyReturnPercent: round2OrNull(valuation.dailyReturnPercent),
});

// Nothing to validate: the portfolio is the caller's, and that's all it needs.
const handler = async (event: WithCaller, context: Dependencies) => {
  const {
    beginTransaction,
    findUserById,
    getCashBalance,
    findFilledTrades,
    findInstrumentsByIds,
    getLatestPrices,
  } = context;
  const { userId } = event.caller;

  // All reads share one snapshot, so cash and positions stay consistent even
  // if an order lands mid-request.
  const tx = await beginTransaction('REPEATABLE READ');
  try {
    const user = await findUserById(tx.manager, userId);
    if (!user) {
      throw createError(404, `User ${userId} not found`);
    }

    const cash = await getCashBalance(tx.manager, userId);
    const holdings = computeHoldings(await findFilledTrades(tx.manager, userId));
    const instrumentIds = holdings.map((holding) => holding.instrumentId);
    const instruments = new Map(
      (await findInstrumentsByIds(tx.manager, instrumentIds)).map((i) => [i.id, i]),
    );
    const prices = await getLatestPrices(tx.manager, instrumentIds);
    // Read-only, so committing only ends the snapshot.
    await tx.commit();

    const valued = holdings.map((holding): ValuedHolding => ({
      holding,
      // orders.instrumentid is a foreign key, so the instrument always exists.
      instrument: instruments.get(holding.instrumentId)!,
      valuation: valueHolding(holding, prices.get(holding.instrumentId)),
    }));
    // Added up before rounding, so the total doesn't pile up rounding errors.
    const positionsValue = valued.reduce(
      (total, { valuation }) => total.plus(valuation.marketValue),
      new Decimal(0),
    );

    const portfolio: Portfolio = {
      userId: user.id,
      accountNumber: user.accountNumber,
      totalAccountValue: round2(cash.balance.plus(positionsValue)),
      cashBalance: round2(cash.balance),
      availableCash: round2(cash.available),
      positions: valued.map(toPosition).toSorted((a, b) => a.ticker.localeCompare(b.ticker)),
    };

    return json(200, portfolio);
  } catch (error) {
    await tx.rollback();
    throw error;
  } finally {
    await tx.release();
  }
};

export default handler;
