import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { Combobox } from './Combobox';

interface Customer {
  id: string;
  name: string;
}

const customers: Customer[] = [
  { id: '1', name: 'María López' },
  { id: '2', name: 'Roberto Díaz' },
  { id: '3', name: 'Brickell Bay Tower' },
];

function Static({ onChange }: { onChange?: (c: Customer | null) => void }) {
  const [value, setValue] = useState<Customer | null>(null);
  return (
    <Combobox
      label="Customer"
      options={customers}
      value={value}
      onChange={(c) => {
        setValue(c);
        onChange?.(c);
      }}
      getOptionKey={(c) => c.id}
      getOptionLabel={(c) => c.name}
    />
  );
}

describe('Combobox', () => {
  it('has combobox semantics wired to a listbox', () => {
    render(<Static />);
    const input = screen.getByRole('combobox', { name: 'Customer' });
    expect(input.getAttribute('aria-expanded')).toBe('false');
    expect(input.getAttribute('aria-autocomplete')).toBe('list');
    const listId = input.getAttribute('aria-controls');
    expect(listId && document.getElementById(listId)?.getAttribute('role')).toBe('listbox');
  });

  it('opens with ArrowDown and moves the active option with the arrow keys', () => {
    render(<Static />);
    const input = screen.getByRole('combobox');
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    expect(input.getAttribute('aria-expanded')).toBe('true');
    const options = screen.getAllByRole('option');
    expect(options).toHaveLength(3);
    expect(input.getAttribute('aria-activedescendant')).toBe(options[0]!.id);

    fireEvent.keyDown(input, { key: 'ArrowDown' });
    expect(input.getAttribute('aria-activedescendant')).toBe(options[1]!.id);
    expect(options[1]!.getAttribute('aria-selected')).toBe('true');

    fireEvent.keyDown(input, { key: 'ArrowUp' });
    fireEvent.keyDown(input, { key: 'ArrowUp' });
    expect(input.getAttribute('aria-activedescendant')).toBe(options[2]!.id);
  });

  it('filters accent-insensitively and selects with Enter', () => {
    const onChange = vi.fn();
    render(<Static onChange={onChange} />);
    const input = screen.getByRole('combobox') as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'diaz' } });
    const options = screen.getAllByRole('option');
    expect(options).toHaveLength(1);
    expect(options[0]!.textContent).toContain('Roberto Díaz');
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onChange).toHaveBeenCalledWith(customers[1]);
    expect(input.value).toBe('Roberto Díaz');
    expect(input.getAttribute('aria-expanded')).toBe('false');
  });

  it('closes with Escape, then clears the value with a second Escape', () => {
    const onChange = vi.fn();
    render(<Static onChange={onChange} />);
    const input = screen.getByRole('combobox') as HTMLInputElement;
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(input.value).toBe('María López');

    fireEvent.keyDown(input, { key: 'ArrowDown' });
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(input.getAttribute('aria-expanded')).toBe('false');
    expect(input.value).toBe('María López');

    fireEvent.keyDown(input, { key: 'Escape' });
    expect(onChange).toHaveBeenLastCalledWith(null);
  });

  it('searches asynchronously, ignores stale answers, and selects', async () => {
    const loadOptions = vi.fn(async (query: string) =>
      customers.filter((c) => c.name.toLowerCase().includes(query.toLowerCase())),
    );
    const onChange = vi.fn();
    function Async() {
      const [value, setValue] = useState<Customer | null>(null);
      return (
        <Combobox
          label="Customer"
          value={value}
          onChange={(c) => {
            setValue(c);
            onChange(c);
          }}
          loadOptions={loadOptions}
          debounceMs={0}
          minChars={2}
          getOptionKey={(c) => c.id}
          getOptionLabel={(c) => c.name}
        />
      );
    }
    render(<Async />);
    const input = screen.getByRole('combobox');
    fireEvent.change(input, { target: { value: 'b' } });
    expect(loadOptions).not.toHaveBeenCalled();
    fireEvent.change(input, { target: { value: 'bri' } });
    await waitFor(() => expect(screen.getAllByRole('option')).toHaveLength(1));
    expect(loadOptions).toHaveBeenLastCalledWith('bri', expect.objectContaining({ signal: expect.any(AbortSignal) }));
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onChange).toHaveBeenCalledWith(customers[2]);
  });
});
