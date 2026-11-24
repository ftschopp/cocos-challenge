import { z } from 'zod';

export const requestSchemas = {
  queryStringParameters: z.object({
    q: z.string({ error: 'is required' }).trim().min(1, 'must not be empty').max(100),
    limit: z.coerce.number().int().min(1).max(50).default(20),
  }),
};
