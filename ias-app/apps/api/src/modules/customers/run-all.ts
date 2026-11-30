/**
 * Runs independent queries concurrently on the pool, or one after another
 * inside a transaction (a transaction is a single connection, and pg refuses
 * overlapping queries on one client from pg@9).
 */
import { PgTransaction } from 'drizzle-orm/pg-core';
import type { DbOrTx } from '../../db/client';

export function isTransaction(db: DbOrTx): boolean {
  return db instanceof PgTransaction;
}

export async function runAll<T extends unknown[]>(
  db: DbOrTx,
  ...tasks: { [K in keyof T]: () => PromiseLike<T[K]> }
): Promise<T> {
  if (isTransaction(db)) {
    const out: unknown[] = [];
    for (const task of tasks) out.push(await task());
    return out as T;
  }
  return (await Promise.all(tasks.map((task) => task()))) as T;
}
