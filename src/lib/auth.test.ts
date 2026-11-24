import middy from '@middy/core';
import httpHeaderNormalizer from '@middy/http-header-normalizer';
import { describe, expect, it } from 'vitest';
import { invoke } from '@test/helpers/http';
import { identifyCaller, type WithCaller } from './auth';
import { jsonErrorHandler } from './errors';
import { json } from './response';

// identifyCaller between what the lambdas put around it (lowercase header names
// before, JSON errors after), with a handler that echoes the caller back.
const handler = middy()
  .use(httpHeaderNormalizer())
  .use(identifyCaller())
  .use(jsonErrorHandler())
  .handler(async (event: WithCaller) => json(200, event.caller));

const call = (headers: Record<string, string>) => invoke(handler, { headers });

describe('identifyCaller', () => {
  it.each([
    ['Bearer 7', { authorization: 'Bearer 7' }],
    ['the header name in any case', { Authorization: 'Bearer 7' }],
    ['the scheme in any case', { authorization: 'bearer 7' }],
  ])('reads the user id from %s', async (_case, headers) => {
    expect(await call(headers)).toEqual({ statusCode: 200, body: { userId: 7 } });
  });

  it.each([
    ['no header', {}],
    ['a bare id', { authorization: '7' }],
    ['another scheme', { authorization: 'Basic Nzo3' }],
    ['a non-numeric id', { authorization: 'Bearer abc' }],
    ['a zero id', { authorization: 'Bearer 0' }],
    ['an id beyond the INT column', { authorization: 'Bearer 2147483648' }],
  ])('answers 401 for %s', async (_case, headers) => {
    expect(await call(headers)).toEqual({
      statusCode: 401,
      body: {
        error: { message: 'Missing or invalid Authorization header: expected Bearer <userId>' },
      },
    });
  });
});
