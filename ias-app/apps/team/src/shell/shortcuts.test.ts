import { describe, expect, it } from 'vitest';
import { INITIAL_STATE, SEQUENCE_TIMEOUT_MS, isTypingTarget, nextShortcut } from './shortcuts';

describe('keyboard shortcuts', () => {
  it('maps single keys to actions', () => {
    expect(nextShortcut(INITIAL_STATE, { key: '/' }).action).toEqual({ type: 'search' });
    expect(nextShortcut(INITIAL_STATE, { key: 'n' }).action).toEqual({ type: 'new-job' });
    expect(nextShortcut(INITIAL_STATE, { key: '?' }).action).toEqual({ type: 'help' });
    expect(nextShortcut(INITIAL_STATE, { key: 'x' }).action).toBeNull();
  });

  it('"g" then a letter goes to a screen, within the timeout', () => {
    const first = nextShortcut(INITIAL_STATE, { key: 'g' }, 1000);
    expect(first.action).toBeNull();
    expect(first.state.pending?.key).toBe('g');
    const second = nextShortcut(first.state, { key: 's' }, 1400);
    expect(second.action).toEqual({ type: 'go', href: '/schedule' });
    expect(second.state.pending).toBeNull();
    // Too slow: the second key is handled on its own ("n" = new job).
    const late = nextShortcut(first.state, { key: 'n' }, 1000 + SEQUENCE_TIMEOUT_MS + 1);
    expect(late.action).toEqual({ type: 'new-job' });
    // Unknown second key cancels the sequence.
    expect(nextShortcut(first.state, { key: 'z' }, 1100).action).toBeNull();
  });

  it('ignores modified keys and composition', () => {
    expect(nextShortcut(INITIAL_STATE, { key: 'n', metaKey: true }).action).toBeNull();
    expect(nextShortcut(INITIAL_STATE, { key: '/', ctrlKey: true }).action).toBeNull();
    expect(nextShortcut({ pending: { key: 'g', at: 0 } }, { key: 's', altKey: true }, 10).action).toBeNull();
    expect(nextShortcut(INITIAL_STATE, { key: 'n', isComposing: true }).action).toBeNull();
  });

  it('never fires while typing in a field', () => {
    const input = document.createElement('input');
    const textarea = document.createElement('textarea');
    const select = document.createElement('select');
    const div = document.createElement('div');
    const editable = document.createElement('div');
    editable.setAttribute('contenteditable', 'true');
    expect(isTypingTarget(input)).toBe(true);
    expect(isTypingTarget(textarea)).toBe(true);
    expect(isTypingTarget(select)).toBe(true);
    expect(isTypingTarget(editable)).toBe(true);
    expect(isTypingTarget(div)).toBe(false);
    expect(isTypingTarget(null)).toBe(false);
  });
});
