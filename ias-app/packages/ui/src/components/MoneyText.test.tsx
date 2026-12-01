import { describe, expect, it } from 'vitest';
import { render } from '@testing-library/react';
import { I18nProvider } from '../providers/I18nProvider';
import { MoneyText } from './MoneyText';

describe('MoneyText', () => {
  it('formats integer cents as dollars with tabular digits', () => {
    const { container } = render(<MoneyText cents={10593} />);
    expect(container.textContent).toBe('$105.93');
    expect(container.firstElementChild?.className).toContain('tabular-nums');
  });

  it('shows thousands separators', () => {
    const { container } = render(<MoneyText cents={895000} />);
    expect(container.textContent).toBe('$8,950.00');
  });

  it('renders negatives as discounts: true minus sign, success color', () => {
    const { container } = render(<MoneyText cents={-5100} />);
    const amount = container.querySelector('[data-negative]')!;
    expect(amount.textContent).toBe('−$51.00');
    expect(amount.className).toContain('text-success');
  });

  it('can force a tone and show a plus sign', () => {
    const { container } = render(<MoneyText cents={2500} tone="danger" showPlus />);
    const amount = container.querySelector('.text-danger')!;
    expect(amount.textContent).toBe('+$25.00');
  });

  it('shows the original price struck through, announced as "Was"', () => {
    const { container } = render(<MoneyText cents={264000} originalCents={289000} />);
    const del = container.querySelector('del')!;
    expect(del.textContent).toBe('Was $2,890.00');
    expect(container.textContent).toContain('$2,640.00');
  });

  it('does not show an original price equal to the amount', () => {
    const { container } = render(<MoneyText cents={4900} originalCents={4900} />);
    expect(container.querySelector('del')).toBeNull();
  });

  it('uses the Spanish locale strings inside I18nProvider', () => {
    const { container } = render(
      <I18nProvider language="es">
        <MoneyText cents={264000} originalCents={289000} />
      </I18nProvider>,
    );
    expect(container.querySelector('del')?.textContent).toContain('Antes');
    expect(container.textContent).toContain('2,640.00');
  });
});
