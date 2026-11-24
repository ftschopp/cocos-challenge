// Lambda entry point and composition root: the endpoint's Middy chain, and the
// real implementations it puts in the handler's context.
import middy from '@middy/core';
import doNotWaitForEmptyEventLoop from '@middy/do-not-wait-for-empty-event-loop';
import httpHeaderNormalizer from '@middy/http-header-normalizer';
import httpJsonBodyParser from '@middy/http-json-body-parser';
import { beginTransaction } from '@/db/data-source';
import { getCashBalance, getShareBalance } from '@/db/repositories/balance.repository';
import { findInstrumentById } from '@/db/repositories/instrument.repository';
import { getLatestPrice } from '@/db/repositories/market-data.repository';
import { insertOrder } from '@/db/repositories/order.repository';
import { lockUser } from '@/db/repositories/user.repository';
import { identifyCaller } from '@/lib/auth';
import { contextInjector } from '@/lib/context-injector';
import { jsonErrorHandler } from '@/lib/errors';
import { zodValidator } from '@/lib/validation';
import lambdaHandler from './handler';
import { requestSchemas } from './schema';

const dependencies = {
  beginTransaction,
  lockUser,
  findInstrumentById,
  getLatestPrice,
  getCashBalance,
  getShareBalance,
  insertOrder,
};

export const handler = middy()
  // The DB pool keeps sockets open between invocations; don't wait for them to close.
  .use(doNotWaitForEmptyEventLoop())
  // Lowercases header names, as identifyCaller expects.
  .use(httpHeaderNormalizer())
  // Before the body is parsed or validated, so a request without a caller gets its 401 first.
  .use(identifyCaller())
  .use(httpJsonBodyParser())
  .use(zodValidator(requestSchemas))
  .use(contextInjector(dependencies))
  // Last, because onError hooks run in reverse order: it's the first to see an error.
  .use(jsonErrorHandler())
  .handler(lambdaHandler);
