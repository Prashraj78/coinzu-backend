import { QueryFailedError } from 'typeorm';

/** Postgres 23505: a unique index refused the row, i.e. someone else got there first. */
export function isUniqueViolation(err: unknown): boolean {
  return err instanceof QueryFailedError && (err.driverError as { code?: string })?.code === '23505';
}
