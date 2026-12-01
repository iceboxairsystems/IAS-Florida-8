import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { CodeInput } from './CodeInput';

function Harness({ onComplete }: { onComplete: (code: string) => void }) {
  const [value, setValue] = useState('');
  return <CodeInput label="6-digit code" value={value} onChange={setValue} onComplete={onComplete} />;
}

describe('CodeInput', () => {
  it('is one real input with one-time-code autofill and a label', () => {
    render(<Harness onComplete={() => {}} />);
    const input = screen.getByLabelText('6-digit code');
    expect(input.getAttribute('autocomplete')).toBe('one-time-code');
    expect(input.getAttribute('inputmode')).toBe('numeric');
  });

  it('keeps digits only and completes at six', () => {
    const onComplete = vi.fn();
    render(<Harness onComplete={onComplete} />);
    const input = screen.getByLabelText('6-digit code') as HTMLInputElement;
    fireEvent.change(input, { target: { value: '12a3' } });
    expect(input.value).toBe('123');
    expect(onComplete).not.toHaveBeenCalled();
    fireEvent.change(input, { target: { value: '123456' } });
    expect(onComplete).toHaveBeenCalledWith('123456');
  });

  it('pulls the code out of a pasted message', () => {
    const onComplete = vi.fn();
    render(<Harness onComplete={onComplete} />);
    const input = screen.getByLabelText('6-digit code') as HTMLInputElement;
    fireEvent.paste(input, { clipboardData: { getData: () => '482913 is your IAS Florida code' } });
    expect(input.value).toBe('482913');
    expect(onComplete).toHaveBeenCalledWith('482913');
  });

  it('announces errors', () => {
    render(<CodeInput label="Code" value="" onChange={() => {}} error="That code didn’t work." />);
    expect(screen.getByRole('alert').textContent).toBe('That code didn’t work.');
    expect(screen.getByLabelText('Code').getAttribute('aria-invalid')).toBe('true');
  });
});
