import { describe, expect, it } from 'vitest';
import { nextOptionName } from './optionNames';

const presets = ['Good', 'Better', 'Best'];
const numbered = (n: number) => `Option ${n}`;

describe('nextOptionName', () => {
  it('continues the numbering of an estimate that started with one option', () => {
    expect(nextOptionName(['Option 1'], presets, numbered)).toBe('Option 2');
    expect(nextOptionName(['Option 1', 'Option 2'], presets, numbered)).toBe('Option 3');
  });

  it('refills a missing preset when the estimate uses presets', () => {
    expect(nextOptionName(['Good', 'Best'], presets, numbered)).toBe('Better');
    expect(nextOptionName(['Good', 'Better', 'Best'], presets, numbered)).toBe('Option 4');
  });

  it('never repeats a name the estimate already has', () => {
    expect(nextOptionName(['Option 2', 'Repair'], presets, numbered)).toBe('Option 3');
    expect(nextOptionName(['Option 3', 'Option 2'], presets, numbered)).toBe('Option 4');
    expect(nextOptionName([], presets, numbered)).toBe('Option 1');
  });
});
