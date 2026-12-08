import type { ReactNode } from 'react';
import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MotionConfig } from 'motion/react';
import { UiProvider } from '@ias/ui';
import { dictionaries } from '../../i18n';
import { AnimatedMoney } from './AnimatedMoney';

function Providers({ children, reduce }: { children: ReactNode; reduce: boolean }) {
  return (
    <UiProvider dictionaries={dictionaries}>
      <MotionConfig reducedMotion={reduce ? 'always' : 'never'}>{children}</MotionConfig>
    </UiProvider>
  );
}

describe('AnimatedMoney', () => {
  it('tells screen readers only the final amount', () => {
    render(<AnimatedMoney cents={30211} />, { wrapper: (p) => <Providers reduce={false} {...p} /> });
    const hidden = document.querySelector('.visually-hidden')!;
    expect(hidden.textContent).toBe('$302.11');
    // Both visible copies are decorative; the invisible one reserves the final width.
    expect(screen.getAllByText('$302.11').length).toBeGreaterThanOrEqual(2);
  });

  it('shows the final amount straight away with reduced motion', () => {
    render(<AnimatedMoney cents={4900} />, { wrapper: (p) => <Providers reduce {...p} /> });
    const visible = Array.from(document.querySelectorAll('[aria-hidden="true"]')).filter((el) => !el.classList.contains('invisible'));
    expect(visible.some((el) => el.textContent === '$49.00')).toBe(true);
  });
});
