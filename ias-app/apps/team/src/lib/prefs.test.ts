import { describe, expect, it, beforeEach } from 'vitest';
import { filtersToRestore, filtersToStore, readFilters, writeFilters } from './prefs';

describe('remembered filters', () => {
  beforeEach(() => window.localStorage.clear());

  it('stores only the named, non-empty params and reads them back', () => {
    const params = new URLSearchParams('filter=completed&tech=&q=carter&page=2');
    const stored = filtersToStore(params, ['filter', 'tech']);
    expect(stored).toEqual({ filter: 'completed' });
    writeFilters('jobs', stored);
    expect(readFilters('jobs')).toEqual({ filter: 'completed' });
  });

  it('removes the entry when nothing is left to remember', () => {
    writeFilters('jobs', { filter: 'completed' });
    writeFilters('jobs', {});
    expect(readFilters('jobs')).toBeNull();
  });

  it('restores stored filters only when the URL carries none of them', () => {
    const stored = { filter: 'unscheduled', tech: 'abc' };
    expect(filtersToRestore(stored, new URLSearchParams(''), ['filter', 'tech'])).toEqual(stored);
    expect(filtersToRestore(stored, new URLSearchParams('q=x'), ['filter', 'tech'])).toEqual(stored);
    // An explicit link to a filter wins over the memory.
    expect(filtersToRestore(stored, new URLSearchParams('filter=today'), ['filter', 'tech'])).toBeNull();
    expect(filtersToRestore(null, new URLSearchParams(''), ['filter'])).toBeNull();
  });

  it('ignores corrupt storage', () => {
    window.localStorage.setItem('ias.filters.jobs', '{not json');
    expect(readFilters('jobs')).toBeNull();
    window.localStorage.setItem('ias.filters.jobs', JSON.stringify({ filter: 3, tech: 'ok' }));
    expect(readFilters('jobs')).toEqual({ tech: 'ok' });
  });
});
