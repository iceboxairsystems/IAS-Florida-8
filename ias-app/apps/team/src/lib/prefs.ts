/**
 * Quick filters remember their last state (per screen) so a dispatcher who
 * works in "Unscheduled" or "Week view" finds it again after visiting a job.
 * Storage is optional: every access is guarded (private mode, blocked storage).
 */
import { useEffect, useRef } from 'react';
import { useSearchParams } from 'react-router';

const PREFIX = 'ias.filters.';

export type Filters = Record<string, string>;

export function readFilters(key: string): Filters | null {
  try {
    const raw = window.localStorage.getItem(PREFIX + key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object') return null;
    const out: Filters = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) if (typeof v === 'string' && v) out[k] = v;
    return out;
  } catch {
    return null;
  }
}

export function writeFilters(key: string, filters: Filters): void {
  try {
    if (Object.keys(filters).length) window.localStorage.setItem(PREFIX + key, JSON.stringify(filters));
    else window.localStorage.removeItem(PREFIX + key);
  } catch {
    /* storage unavailable: filters just won't be remembered */
  }
}

/**
 * The filters to apply when a screen opens: the stored ones, only when the URL
 * carries none of `names` (an explicit link always wins). Null = nothing to apply.
 */
export function filtersToRestore(stored: Filters | null, current: URLSearchParams, names: readonly string[]): Filters | null {
  if (!stored) return null;
  if (names.some((name) => current.has(name))) return null;
  const subset: Filters = {};
  for (const name of names) if (stored[name]) subset[name] = stored[name]!;
  return Object.keys(subset).length ? subset : null;
}

/** The subset of `current` worth remembering. */
export function filtersToStore(current: URLSearchParams, names: readonly string[]): Filters {
  const subset: Filters = {};
  for (const name of names) {
    const value = current.get(name);
    if (value) subset[name] = value;
  }
  return subset;
}

/**
 * Keeps the listed search params in sync with localStorage: restores them on
 * entry (when the URL has none) and stores every change.
 */
export function useRememberedParams(key: string, names: readonly string[]): void {
  const [params, setParams] = useSearchParams();
  const restored = useRef(false);
  const skipWrite = useRef(false);
  const namesKey = names.join('|');

  useEffect(() => {
    if (restored.current) return;
    restored.current = true;
    const next = filtersToRestore(readFilters(key), params, names);
    if (!next) return;
    skipWrite.current = true;
    const merged = new URLSearchParams(params);
    for (const [k, v] of Object.entries(next)) merged.set(k, v);
    setParams(merged, { replace: true });
    // Restoring runs once, on entry.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, namesKey]);

  useEffect(() => {
    if (!restored.current) return;
    if (skipWrite.current) {
      skipWrite.current = false;
      return;
    }
    writeFilters(key, filtersToStore(params, names));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, namesKey, params]);
}
