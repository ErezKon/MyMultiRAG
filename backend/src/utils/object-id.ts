import { Types } from 'mongoose';
import { AppError } from './errors';

const OBJECT_ID_RE = /^[a-f0-9]{24}$/i;

/** True when `value` is a 24-hex-character ObjectId string. */
export function isObjectIdString(value: unknown): value is string {
    return typeof value === 'string' && OBJECT_ID_RE.test(value);
}

/**
 * Validate an id coming from a request before it reaches a query.
 * @throws AppError 400 `INVALID_ID`
 */
export function assertObjectId(value: unknown, name = 'id'): Types.ObjectId {
    if (!isObjectIdString(value)) {
        throw new AppError(400, 'INVALID_ID', `Invalid ${name}`);
    }
    return new Types.ObjectId(value);
}
