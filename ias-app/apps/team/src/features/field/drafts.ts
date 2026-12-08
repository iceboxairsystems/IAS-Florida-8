/**
 * Drafts kept on the device until they are saved: the work summary and
 * inspection notes survive a dropped signal, a reload or a dead battery.
 * Storage can be missing or full (private mode), so every access is guarded
 * and the app works without it. The hook also reports when the draft was last
 * written, so the screen can say "Saved on this phone · 2:14 PM".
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

function readStored<T>(key: string, now: number): StoredDraft<T> | null {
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
    return parsed as StoredDraft<T>;
  } catch {
    return null;
  }
}

export function readDraft<T>(key: string, now = Date.now()): T | null {
  const stored = readStored<T>(key, now);
  return stored ? stored.value : null;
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
  /** When the draft was last written to the device (ms since epoch), or null. */
  savedAt: number | null;
  /** True between an edit and its (debounced) write. */
  saving: boolean;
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
    const stored = key ? readStored<T>(key, Date.now()) : null;
    if (stored) return { value: stored.value, restored: true, savedAt: stored.savedAt as number | null };
    return {
      value: typeof initial === 'function' ? (initial as () => T)() : initial,
      restored: false,
      savedAt: null as number | null,
    };
  });
  const [saving, setSaving] = useState(false);
  const dirty = useRef(false);

  useEffect(() => {
    if (!key || !dirty.current) return;
    const id = window.setTimeout(() => {
      // Cleared (saved) since this change was made: don't bring the draft back.
      if (!dirty.current) return;
      if (isEmptyRef.current?.(state.value)) {
        clearDraft(key);
        setState((prev) => ({ ...prev, savedAt: null }));
      } else {
        const at = Date.now();
        if (writeDraft(key, state.value, at)) setState((prev) => ({ ...prev, savedAt: at }));
      }
      setSaving(false);
    }, delayMs);
    return () => window.clearTimeout(id);
  }, [key, state.value, delayMs]);

  const setValue = useCallback(
    (next: T | ((prev: T) => T)) => {
      dirty.current = true;
      if (key) setSaving(true);
      setState((prev) => ({
        ...prev,
        value: typeof next === 'function' ? (next as (p: T) => T)(prev.value) : next,
      }));
    },
    [key],
  );

  const clear = useCallback(() => {
    dirty.current = false;
    setSaving(false);
    if (key) clearDraft(key);
    setState((prev) => ({ ...prev, savedAt: null }));
  }, [key]);

  return { value: state.value, setValue, clear, restored: state.restored, savedAt: state.savedAt, saving };
}
