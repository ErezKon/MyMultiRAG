import type { z } from 'zod';
import { AppError, formatZodError } from './errors';

/**
 * Parse request input (body, query, params) with a zod schema.
 * @throws AppError 400 `VALIDATION_ERROR` with a readable message.
 */
export function parseInput<S extends z.ZodType>(schema: S, data: unknown): z.output<S> {
    const result = schema.safeParse(data);
    if (!result.success) {
        throw new AppError(400, 'VALIDATION_ERROR', formatZodError(result.error));
    }
    return result.data;
}
