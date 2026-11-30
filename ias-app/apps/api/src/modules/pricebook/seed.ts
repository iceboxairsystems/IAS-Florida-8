/**
 * Price book seed. Owner: money agent.
 * Cross-module contract: called by src/db/seed.ts. Idempotent (upsert by code).
 */
import type { DbOrTx } from '../../db/client';

export async function seedPriceBook(_db: DbOrTx): Promise<void> {}
