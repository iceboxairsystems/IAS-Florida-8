import { describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { ConfirmDialog, Dialog } from './Dialog';

function Harness({ onClose }: { onClose?: () => void }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Open
      </button>
      <Dialog
        open={open}
        onClose={() => {
          onClose?.();
          setOpen(false);
        }}
        title="Reschedule visit"
        description="The customer gets a text."
        footer={
          <>
            <button type="button">Cancel</button>
            <button type="button">Save</button>
          </>
        }
      >
        <input aria-label="Date" />
      </Dialog>
    </>
  );
}

describe('Dialog', () => {
  it('is an accessible modal labelled by its title', async () => {
    render(<Harness />);
    fireEvent.click(screen.getByText('Open'));
    const dialog = await screen.findByRole('dialog');
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(screen.getByRole('dialog', { name: 'Reschedule visit' })).toBe(dialog);
    expect(dialog.getAttribute('aria-describedby')).toBeTruthy();
  });

  it('moves focus inside, traps Tab / Shift+Tab, and locks page scroll', async () => {
    render(<Harness />);
    fireEvent.click(screen.getByText('Open'));
    const dialog = await screen.findByRole('dialog');

    const date = screen.getByLabelText('Date');
    await waitFor(() => expect(document.activeElement).toBe(date));
    expect(document.body.style.overflow).toBe('hidden');

    const focusables = Array.from(dialog.querySelectorAll<HTMLElement>('button, input'));
    const first = focusables[0]!;
    const last = focusables[focusables.length - 1]!;

    last.focus();
    fireEvent.keyDown(last, { key: 'Tab' });
    expect(document.activeElement).toBe(first);

    first.focus();
    fireEvent.keyDown(first, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(last);
  });

  it('closes on Escape and restores focus to the trigger', async () => {
    const onClose = vi.fn();
    render(<Harness onClose={onClose} />);
    const trigger = screen.getByText('Open');
    trigger.focus();
    fireEvent.click(trigger);
    await screen.findByRole('dialog');

    act(() => {
      fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    });
    expect(onClose).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(document.activeElement).toBe(trigger));
    await waitFor(() => expect(document.body.style.overflow).toBe(''));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('closes from the close button', async () => {
    const onClose = vi.fn();
    render(<Harness onClose={onClose} />);
    fireEvent.click(screen.getByText('Open'));
    await screen.findByRole('dialog');
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe('ConfirmDialog', () => {
  it('closes itself after the confirmation succeeds', async () => {
    const onClose = vi.fn();
    const onConfirm = vi.fn(() => new Promise<void>((resolve) => setTimeout(resolve, 10)));
    render(<ConfirmDialog open onClose={onClose} onConfirm={onConfirm} title="Remove this person?" confirmLabel="Remove" danger />);
    fireEvent.click(await screen.findByRole('button', { name: 'Remove' }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  });

  it('stays open when the confirmation fails', async () => {
    const onClose = vi.fn();
    const onConfirm = vi.fn(() => Promise.reject(new Error('nope')));
    render(<ConfirmDialog open onClose={onClose} onConfirm={onConfirm} title="Archive?" confirmLabel="Archive" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Archive' }));
    await waitFor(() => expect(onConfirm).toHaveBeenCalledTimes(1));
    await new Promise((r) => setTimeout(r, 20));
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Archive' })).toBeTruthy();
  });
});
