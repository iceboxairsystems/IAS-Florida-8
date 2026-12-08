import { describe, expect, it } from 'vitest';
import { render } from '@testing-library/react';
import { Highlight, matchRange } from './Highlight';

describe('matchRange', () => {
  it('ignores case and accents and returns code-point indexes', () => {
    expect(matchRange('María Rodríguez', 'maria')).toEqual([0, 5]);
    expect(matchRange('María Rodríguez', 'RODRI')).toEqual([6, 11]);
    expect(matchRange('José Núñez', 'nunez')).toEqual([5, 10]);
  });

  it('returns null for no match or a blank query', () => {
    expect(matchRange('Brickell Bay', 'doral')).toBeNull();
    expect(matchRange('Brickell Bay', '   ')).toBeNull();
    expect(matchRange('Brickell Bay', '')).toBeNull();
  });
});

describe('Highlight', () => {
  it('wraps the match in a <mark> and keeps the original spelling', () => {
    const { container } = render(<Highlight text="María Rodríguez" query="rodri" />);
    expect(container.textContent).toBe('María Rodríguez');
    expect(container.querySelector('mark')?.textContent).toBe('Rodrí');
  });

  it('renders plain text without a query', () => {
    const { container } = render(<Highlight text="Carlos" query="" />);
    expect(container.querySelector('mark')).toBeNull();
    expect(container.textContent).toBe('Carlos');
  });
});
