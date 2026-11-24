import type { MiddlewareObj } from '@middy/core';
import type { APIGatewayProxyStructuredResultV2 } from 'aws-lambda';
import { json } from './response';

/** Shape of @middy/util's HttpError (what createError() returns). */
type ExposedHttpError = {
  statusCode: number;
  expose: true;
  message: string;
  cause?: { details?: unknown };
};

const isExposedHttpError = (error: unknown): error is ExposedHttpError =>
  error instanceof Error &&
  typeof (error as { statusCode?: unknown }).statusCode === 'number' &&
  (error as { expose?: unknown }).expose === true;

/**
 * Turns errors into JSON responses. 4xx HttpErrors, from createError() in the
 * handlers, the middlewares and Middy itself, keep their status and message.
 * Anything else is logged and hidden behind a generic 500.
 */
export const jsonErrorHandler = (): MiddlewareObj<unknown, APIGatewayProxyStructuredResultV2> => ({
  onError: (request) => {
    const { error } = request;

    if (isExposedHttpError(error)) {
      // Only `details` is echoed back: Middy's own errors put the raw body in cause.data.
      request.response = json(error.statusCode, {
        error: { message: error.message, details: error.cause?.details },
      });
      return;
    }

    console.error('Unhandled error', error);
    request.response = json(500, { error: { message: 'Internal Server Error' } });
  },
});
