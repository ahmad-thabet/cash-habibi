import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EmptyState, ErrorState } from './pages/State';

describe('state patterns', () => {
  afterEach(cleanup);

  it('error state retries and reveals detail on request', () => {
    const retry = vi.fn();
    render(<ErrorState error={new Error('boom 500')} onRetry={retry} />);
    expect(screen.queryByText('boom 500')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'showDetails' }));
    expect(screen.getByText('boom 500')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'retry' }));
    expect(retry).toHaveBeenCalledTimes(1);
  });

  it('empty state shows the action only when given one', () => {
    const go = vi.fn();
    const { rerender } = render(<EmptyState message="Nothing here" />);
    expect(screen.queryByRole('button')).toBeNull();
    rerender(<EmptyState message="Nothing here" actionLabel="Add" onAction={go} />);
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    expect(go).toHaveBeenCalled();
  });
});
