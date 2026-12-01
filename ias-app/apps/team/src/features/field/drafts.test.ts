// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { DRAFT_MAX_AGE_MS, clearDraft, draftKey, readDraft, useDraft, writeDraft } from './drafts';

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  window.localStorage.clear();
});

describe('draft storage', () => {
  it('round-trips a value', () => {
    const key = draftKey('job', 'j1', 'summary');
    expect(key).toBe('ias.draft.job.j1.summary');
    expect(writeDraft(key, { text: 'Replaced capacitor' })).toBe(true);
    expect(readDraft(key)).toEqual({ text: 'Replaced capacitor' });
    clearDraft(key);
    expect(readDraft(key)).toBeNull();
  });

  it('drops drafts that are too old', () => {
    const key = draftKey('old');
    writeDraft(key, 'x', 1_000);
    expect(readDraft(key, 1_000 + DRAFT_MAX_AGE_MS + 1)).toBeNull();
    expect(window.localStorage.getItem(key)).toBeNull();
  });

  it('ignores broken or foreign data', () => {
    window.localStorage.setItem('ias.draft.bad', '{not json');
    window.localStorage.setItem('ias.draft.foreign', JSON.stringify({ hello: 1 }));
    expect(readDraft('ias.draft.bad')).toBeNull();
    expect(readDraft('ias.draft.foreign')).toBeNull();
  });

  it('never throws when storage is blocked or full', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('quota', 'QuotaExceededError');
    });
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('denied', 'SecurityError');
    });
    expect(writeDraft('k', 'v')).toBe(false);
    expect(readDraft('k')).toBeNull();
    expect(() => clearDraft('k')).not.toThrow();
  });
});

describe('useDraft', () => {
  it('restores a saved draft and persists edits after a pause', () => {
    vi.useFakeTimers();
    const key = draftKey('job', 'j2', 'summary');
    writeDraft(key, 'Cleaned the drain');
    const { result, unmount } = renderHook(() => useDraft(key, ''));
    expect(result.current.value).toBe('Cleaned the drain');
    expect(result.current.restored).toBe(true);

    act(() => result.current.setValue('Cleaned the drain line and pan'));
    expect(readDraft(key)).toBe('Cleaned the drain');
    act(() => {
      vi.advanceTimersByTime(500);
    });
    expect(readDraft(key)).toBe('Cleaned the drain line and pan');
    unmount();
  });

  it('starts from the initial value, removes empty drafts and clears after saving', () => {
    vi.useFakeTimers();
    const key = draftKey('finding', 'j3', 'general');
    const { result } = renderHook(() =>
      useDraft(key, 'from server', { isEmpty: (v) => !v.trim() }),
    );
    expect(result.current.value).toBe('from server');
    expect(result.current.restored).toBe(false);

    act(() => result.current.setValue('typed'));
    act(() => {
      vi.advanceTimersByTime(500);
    });
    expect(readDraft(key)).toBe('typed');

    act(() => result.current.setValue('   '));
    act(() => {
      vi.advanceTimersByTime(500);
    });
    expect(readDraft(key)).toBeNull();

    act(() => result.current.setValue('final'));
    act(() => result.current.clear());
    act(() => {
      vi.advanceTimersByTime(500);
    });
    expect(readDraft(key)).toBeNull();
  });
});
