import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import './i18n';
import { LOCK_AFTER_MS, ScreenLock, ScreenLockSettings } from './pages/ScreenLock';

// #390: set a PIN, the screen locks after inactivity, only the right PIN opens it.
beforeEach(() => localStorage.clear());
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const setPin = async (pin: string) => {
  render(<ScreenLockSettings />);
  fireEvent.change(screen.getByLabelText(/PIN \(4-12/, { exact: false }), {
    target: { value: pin },
  });
  fireEvent.change(screen.getByLabelText('Confirm PIN'), { target: { value: pin } });
  fireEvent.click(screen.getByRole('button', { name: 'Turn on' }));
  await waitFor(() => expect(localStorage.getItem('ledger.lockPin')).not.toBeNull());
};

describe('screen lock (#390)', () => {
  it('locks after inactivity and opens only with the right PIN', async () => {
    await setPin('1234');
    vi.useFakeTimers();
    render(<ScreenLock />);
    act(() => vi.advanceTimersByTime(LOCK_AFTER_MS + 1000));
    expect(screen.getByRole('dialog', { name: 'Locked' })).toBeTruthy();
    vi.useRealTimers();

    const input = screen.getAllByLabelText(/PIN \(4-12/, { exact: false })[1]!;
    fireEvent.change(input, { target: { value: '0000' } });
    fireEvent.click(screen.getByRole('button', { name: 'Unlock' }));
    await screen.findByRole('alert');
    expect(screen.getByRole('dialog', { name: 'Locked' })).toBeTruthy();

    fireEvent.change(input, { target: { value: '1234' } });
    fireEvent.click(screen.getByRole('button', { name: 'Unlock' }));
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Locked' })).toBeNull(),
    );
  });

  it('never locks when no PIN is set', async () => {
    vi.useFakeTimers();
    render(<ScreenLock />);
    vi.advanceTimersByTime(LOCK_AFTER_MS + 1000);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('rejects a short PIN and a mismatch', async () => {
    render(<ScreenLockSettings />);
    fireEvent.change(screen.getByLabelText(/PIN \(4-12/, { exact: false }), {
      target: { value: '12' },
    });
    fireEvent.change(screen.getByLabelText('Confirm PIN'), { target: { value: '12' } });
    fireEvent.click(screen.getByRole('button', { name: 'Turn on' }));
    await screen.findByRole('alert');
    expect(localStorage.getItem('ledger.lockPin')).toBeNull();

    fireEvent.change(screen.getByLabelText(/PIN \(4-12/, { exact: false }), {
      target: { value: '1234' },
    });
    fireEvent.change(screen.getByLabelText('Confirm PIN'), { target: { value: '1235' } });
    fireEvent.click(screen.getByRole('button', { name: 'Turn on' }));
    await screen.findByRole('alert');
    expect(localStorage.getItem('ledger.lockPin')).toBeNull();
  });
});
