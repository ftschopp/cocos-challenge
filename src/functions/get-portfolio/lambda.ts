// Lambda entry point and composition root: the endpoint's Middy chain, and the
// real implementations it puts in the handler's context.
import middy from '@middy/core';
import doNotWaitForEmptyEventLoop from '@middy/do-not-wait-for-empty-event-loop';
import httpHeaderNormalizer from '@middy/http-header-normalizer';
import { beginTransaction } from '@/db/data-source';
import { getCashBalance } from '@/db/repositories/balance.repository';
import { findInstrumentsByIds } from '@/db/repositories/instrument.repository';
import { getLatestPrices } from '@/db/repositories/market-data.repository';
import { findFilledTrades } from '@/db/repositories/order.repository';
import { findUserById } from '@/db/repositories/user.repository';
import { identifyCaller } from '@/lib/auth';
import { contextInjector } from '@/lib/context-injector';
import { jsonErrorHandler } from '@/lib/errors';
import lambdaHandler from './handler';

const dependencies = {
  beginTransaction,
  findUserById,
  getCashBalance,
  findFilledTrades,
  findInstrumentsByIds,
  getLatestPrices,
};

export const handler = middy()
  // The DB pool keeps sockets open between invocations; don't wait for them to close.
  .use(doNotWaitForEmptyEventLoop())
  // Lowercases header names, as identifyCaller expects.
  .use(httpHeaderNormalizer())
  .use(identifyCaller())
  .use(contextInjector(dependencies))
  // Last, because onError hooks run in reverse order: it's the first to see an error.
  .use(jsonErrorHandler())
  .handler(lambdaHandler);
