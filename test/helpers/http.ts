import type {
  APIGatewayProxyEventV2,
  APIGatewayProxyStructuredResultV2,
  Context,
} from 'aws-lambda';

export type HttpRequest = {
  method?: string;
  path?: string;
  pathParameters?: Record<string, string>;
  queryStringParameters?: Record<string, string>;
  headers?: Record<string, string>;
  /** Serialized as JSON unless it's already a string. */
  body?: unknown;
};

export type HttpResponse<T = unknown> = {
  statusCode: number | undefined;
  body: T;
};

type Result = APIGatewayProxyStructuredResultV2;
type LambdaHandler = (event: APIGatewayProxyEventV2, context: Context) => Promise<Result>;

/** The header that says which user a request acts for (see src/lib/auth.ts). */
export const bearer = (userId: number | string): Record<string, string> => ({
  authorization: `Bearer ${userId}`,
});

/** An API Gateway HTTP API (payload v2) event, as serverless-offline and AWS send it. */
export const httpEvent = ({
  method = 'GET',
  path = '/',
  pathParameters,
  queryStringParameters,
  headers,
  body,
}: HttpRequest = {}): APIGatewayProxyEventV2 => ({
  version: '2.0',
  routeKey: `${method} ${path}`,
  rawPath: path,
  rawQueryString: new URLSearchParams(queryStringParameters).toString(),
  headers: {
    ...(body === undefined ? {} : { 'content-type': 'application/json' }),
    ...headers,
  },
  pathParameters,
  queryStringParameters,
  body: body === undefined || typeof body === 'string' ? body : JSON.stringify(body),
  isBase64Encoded: false,
  requestContext: {
    accountId: 'test',
    apiId: 'test',
    domainName: 'localhost',
    domainPrefix: 'localhost',
    http: { method, path, protocol: 'HTTP/1.1', sourceIp: '127.0.0.1', userAgent: 'vitest' },
    requestId: 'test',
    routeKey: `${method} ${path}`,
    stage: '$default',
    time: new Date().toISOString(),
    timeEpoch: Date.now(),
  },
});

const lambdaContext = (): Context =>
  ({
    callbackWaitsForEmptyEventLoop: true,
    functionName: 'test',
    awsRequestId: 'test',
    getRemainingTimeInMillis: () => 10_000,
  }) as unknown as Context;

/** A handler's response with its JSON body parsed. */
export const parseResponse = <T = unknown>(response: Result): HttpResponse<T> => ({
  statusCode: response.statusCode,
  body: JSON.parse(response.body ?? 'null') as T,
});

/**
 * Invokes a Lambda handler (its whole Middy chain included) and parses its JSON body.
 * Middy types the handler with what its middlewares add (`event.caller`, the
 * dependencies in the context), which the raw event and context don't have yet;
 * hence the `never` parameters.
 */
export const invoke = async <T = unknown>(
  handler: (event: never, context: never) => unknown,
  request: HttpRequest,
): Promise<HttpResponse<T>> =>
  parseResponse<T>(
    await (handler as unknown as LambdaHandler)(httpEvent(request), lambdaContext()),
  );
