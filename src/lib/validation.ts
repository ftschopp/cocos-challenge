import type { MiddlewareObj } from '@middy/core';
import { createError } from '@middy/util';
import type { APIGatewayProxyEventV2 } from 'aws-lambda';
import type { z } from 'zod';

export type RequestSchemas = {
  pathParameters?: z.ZodType;
  queryStringParameters?: z.ZodType;
  body?: z.ZodType;
};

type RequestPart = keyof RequestSchemas;
const REQUEST_PARTS: readonly RequestPart[] = ['pathParameters', 'queryStringParameters', 'body'];

/**
 * The API Gateway event after validation: each part with a schema holds its parsed
 * value; the rest keep their raw API Gateway type.
 */
export type ValidatedEvent<S> = Omit<APIGatewayProxyEventV2, keyof S> & {
  [K in keyof S]: z.output<S[K]>;
};

export type ValidationIssue = {
  path: string;
  message: string;
};

/**
 * Validates and replaces event parts with their parsed zod output (the same way
 * http-json-body-parser replaces the raw body). Every issue across all parts is
 * reported together as a single 400.
 */
export const zodValidator = <S>(schemas: S & RequestSchemas): MiddlewareObj<ValidatedEvent<S>> => ({
  before: (request) => {
    const event = request.event as unknown as Record<RequestPart, unknown>;
    const issues: ValidationIssue[] = [];

    for (const part of REQUEST_PARTS) {
      const schema = schemas[part];
      if (!schema) continue;

      const result = schema.safeParse(event[part] ?? {});
      if (result.success) {
        event[part] = result.data;
      } else {
        issues.push(
          ...result.error.issues.map((issue) => ({
            path: [part, ...issue.path.map(String)].join('.'),
            message: issue.message,
          })),
        );
      }
    }

    if (issues.length > 0) {
      throw createError(400, 'Invalid request', { cause: { details: issues } });
    }
  },
});
