import { z } from 'zod';
import { idPathParam } from '@/lib/schemas';

export const requestSchemas = { pathParameters: z.object({ orderId: idPathParam }) };
