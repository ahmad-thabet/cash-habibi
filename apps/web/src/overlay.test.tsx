import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import './i18n';
import { Dialog } from './pages/Dialog';
import { Tooltip } from './pages/Tooltip';

describe('Dialog', () => {
  it('is named by its title and closes on cancel', () => {
    const onClose = vi.fn();
    render(
      <Dialog open onClose={onClose} title="Delete demo">
        <p>body</p>
      </Dialog>,
    );
    expect(screen.getByRole('dialog', { name: 'Delete demo' })).toBeTruthy();
    fireEvent(screen.getByRole('dialog'), new Event('cancel', { cancelable: true }));
    expect(onClose).toHaveBeenCalled();
  });
});

describe('Tooltip', () => {
  it('shows on focus and hides on Escape', () => {
    render(
      <Tooltip text="Hint">
        <button type="button">Go</button>
      </Tooltip>,
    );
    const tip = screen.getByRole('tooltip', { hidden: true });
    expect(tip.hasAttribute('hidden')).toBe(true);
    fireEvent.focus(screen.getByRole('button', { name: 'Go' }));
    expect(tip.hasAttribute('hidden')).toBe(false);
    fireEvent.keyDown(screen.getByRole('button', { name: 'Go' }), { key: 'Escape' });
    expect(tip.hasAttribute('hidden')).toBe(true);
    expect(
      screen.getByRole('button', { name: 'Go' }).parentElement?.getAttribute('aria-describedby'),
    ).toBe(tip.id);
  });
});
