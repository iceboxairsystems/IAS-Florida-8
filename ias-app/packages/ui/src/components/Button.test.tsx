import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { Button, buttonClasses } from './Button';
import { IconButton } from './IconButton';

describe('Button', () => {
  it('renders a type="button" by default and fires onClick', () => {
    const onClick = vi.fn();
    render(<Button onClick={onClick}>Schedule</Button>);
    const button = screen.getByRole('button', { name: 'Schedule' });
    expect(button.getAttribute('type')).toBe('button');
    fireEvent.click(button);
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('is disabled and busy while loading, and does not fire onClick', () => {
    const onClick = vi.fn();
    render(
      <Button loading onClick={onClick}>
        Save
      </Button>,
    );
    const button = screen.getByRole('button', { name: /save/i });
    expect(button).toHaveProperty('disabled', true);
    expect(button.getAttribute('aria-busy')).toBe('true');
    fireEvent.click(button);
    expect(onClick).not.toHaveBeenCalled();
  });

  it('renders icons on both sides and supports full width', () => {
    render(
      <Button iconLeft={<svg data-testid="left" />} iconRight={<svg data-testid="right" />} fullWidth variant="outline">
        Next
      </Button>,
    );
    expect(screen.getByTestId('left')).toBeTruthy();
    expect(screen.getByTestId('right')).toBeTruthy();
    expect(screen.getByRole('button').className).toContain('w-full');
  });

  it('maps variants and sizes to classes (primary = sunset gradient)', () => {
    expect(buttonClasses()).toContain('bg-sunset');
    expect(buttonClasses({ variant: 'danger' })).toContain('bg-danger-solid');
    expect(buttonClasses({ size: 'lg' })).toContain('h-13');
    expect(buttonClasses({ size: 'md' })).toContain('h-11');
  });

  it('IconButton requires an accessible label', () => {
    render(<IconButton label="Call customer" icon={<svg />} />);
    expect(screen.getByRole('button', { name: 'Call customer' })).toBeTruthy();
  });
});
