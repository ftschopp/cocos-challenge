// Lambda entry point and composition root: the endpoint's Middy chain, and the
// real implementations it puts in the handler's context.
import middy from '@middy/core';
import doNotWaitForEmptyEventLoop from '@middy/do-not-wait-for-empty-event-loop';
import { withManager } from '@/db/data-source';
import { findInstrumentMatches } from '@/db/repositories/instrument.repository';
import { getLatestPrices } from '@/db/repositories/market-data.repository';
import { contextInjector } from '@/lib/context-injector';
import { jsonErrorHandler } from '@/lib/errors';
import { zodValidator } from '@/lib/validation';
import lambdaHandler from './handler';
import { requestSchemas } from './schema';

const dependencies = { withManager, findInstrumentMatches, getLatestPrices };

export const handler = middy()
  // The DB pool keeps sockets open between invocations; don't wait for them to close.
  .use(doNotWaitForEmptyEventLoop())
  .use(zodValidator(requestSchemas))
  .use(contextInjector(dependencies))
  // Last, because onError hooks run in reverse order: it's the first to see an error.
  .use(jsonErrorHandler())
  .handler(lambdaHandler);
