import type { MiddlewareObj } from '@middy/core';
import type { Context } from 'aws-lambda';

/**
 * Puts the Lambda's dependencies in its context before the handler runs, and the
 * handler takes them from there: `const { insertOrder } = context`. Middy adds
 * their types to the chain's context, so a handler whose dependencies aren't
 * injected doesn't compile.
 */
export const contextInjector = <D>(
  dependencies: D,
): MiddlewareObj<unknown, unknown, Error, Context & D> => ({
  before: (request) => {
    Object.assign(request.context, dependencies);
  },
});
