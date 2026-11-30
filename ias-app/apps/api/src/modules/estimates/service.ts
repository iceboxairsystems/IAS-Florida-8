/**
 * Estimates. Owner: money agent.
 * Cross-module contract (keep these signatures):
 */
import type { DbOrTx } from '../../db/client';

/** Worker task: marks sent estimates past validUntil as expired. Returns how many changed. */
export async function expireEstimates(_db: DbOrTx, _now: Date = new Date()): Promise<number> {
  return 0;
}
