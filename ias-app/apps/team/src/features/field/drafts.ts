/**
 * Drafts kept on the device until they are saved: the work summary and
 * inspection notes survive a dropped signal, a reload or a dead battery.
 * Storage can be missing or full (private mode), so every access is guarded
 * and the app works without it.
 */
import { useCallback, useEffect, useRef, useState } from 'react';

const PREFIX = 'ias.draft.';
/** Drafts older than this are dropped when read (a job is done within days). */
export const DRAFT_MAX_AGE_MS = 14 * 24 * 60 * 60 * 1000;

interface StoredDraft<T> {
  v: 1;
  savedAt: number;
  value: T;
}

function storage(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    return null;
  }
}

export function draftKey(...parts: string[]): string {
  return PREFIX + parts.join('.');
}

export function readDraft<T>(key: string, now = Date.now()): T | null {
  try {
    const raw = storage()?.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredDraft<T>> | null;
    if (!parsed || parsed.v !== 1 || typeof parsed.savedAt !== 'number' || !('value' in parsed))
      return null;
    if (now - parsed.savedAt > DRAFT_MAX_AGE_MS) {
      clearDraft(key);
      return null;
    }
    return parsed.value as T;
  } catch {
    return null;
  }
}

export function writeDraft<T>(key: string, value: T, now = Date.now()): boolean {
  try {
    const store = storage();
    if (!store) return false;
    const payload: StoredDraft<T> = { v: 1, savedAt: now, value };
    store.setItem(key, JSON.stringify(payload));
    return true;
  } catch {
    return false;
  }
}

export function clearDraft(key: string): void {
  try {
    storage()?.removeItem(key);
  } catch {
    /* storage unavailable */
  }
}

export interface DraftState<T> {
  value: T;
  setValue: (next: T | ((prev: T) => T)) => void;
  /** Forget the draft (call after the server saved it). */
  clear: () => void;
  /** True when the value came from a saved draft. */
  restored: boolean;
}

/**
 * State mirrored to localStorage (debounced). `empty(value)` decides when the
 * draft is removed instead of stored (e.g. blank text).
 */
export function useDraft<T>(
  key: string | null,
  initial: T | (() => T),
  options: { delayMs?: number; isEmpty?: (value: T) => boolean } = {},
): DraftState<T> {
  const { delayMs = 400 } = options;
  const isEmptyRef = useRef(options.isEmpty);
  isEmptyRef.current = options.isEmpty;
  const [state, setState] = useState(() => {
    const stored = key ? readDraft<T>(key) : null;
    if (stored !== null) return { value: stored, restored: true };
    return {
      value: typeof initial === 'function' ? (initial as () => T)() : initial,
      restored: false,
    };
  });
  const dirty = useRef(false);

  useEffect(() => {
    if (!key || !dirty.current) return;
    const id = window.setTimeout(() => {
      // Cleared (saved) since this change was made: don't bring the draft back.
      if (!dirty.current) return;
      if (isEmptyRef.current?.(state.value)) clearDraft(key);
      else writeDraft(key, state.value);
    }, delayMs);
    return () => window.clearTimeout(id);
  }, [key, state.value, delayMs]);

  const setValue = useCallback((next: T | ((prev: T) => T)) => {
    dirty.current = true;
    setState((prev) => ({
      restored: prev.restored,
      value: typeof next === 'function' ? (next as (p: T) => T)(prev.value) : next,
    }));
  }, []);

  const clear = useCallback(() => {
    dirty.current = false;
    if (key) clearDraft(key);
  }, [key]);

  return { value: state.value, setValue, clear, restored: state.restored };
}
