import type { MiddlewareObj } from '@middy/core';
import { createError } from '@middy/util';
import type { APIGatewayProxyEventV2 } from 'aws-lambda';
import { PG_INT_MAX } from '@/db/limits';
import type { ValidatedEvent } from './validation';

/** The user a request acts for. */
export type Caller = { userId: number };

/** What identifyCaller adds to the event. */
export type WithCaller = { caller: Caller };

/** A validated event (lib/validation.ts) that also carries its caller. */
export type CallerEvent<S> = ValidatedEvent<S> & WithCaller;

// The scheme is case-insensitive in HTTP; the id is a positive integer.
const BEARER_USER_ID = /^Bearer +([1-9]\d*)$/i;

/**
 * Identifies the caller from `Authorization: Bearer <userId>`, and ends the
 * request with a 401 when the header is missing or invalid.
 *
 * This is NOT authentication, which the challenge leaves out: the "token" is the
 * user id itself, so any client can act as any user. It travels where a JWT
 * will, so adding authentication only changes this middleware, to take the user
 * from a verified token. Handlers and clients stay the same.
 */
export const identifyCaller = (): MiddlewareObj<APIGatewayProxyEventV2 & WithCaller> => ({
  before: ({ event }) => {
    const match = BEARER_USER_ID.exec(event.headers.authorization ?? '');
    const userId = Number(match?.[1]);
    // An id beyond the users.id INT column can't be a user.
    if (!match || userId > PG_INT_MAX) {
      throw createError(401, 'Missing or invalid Authorization header: expected Bearer <userId>');
    }
    event.caller = { userId };
  },
});
