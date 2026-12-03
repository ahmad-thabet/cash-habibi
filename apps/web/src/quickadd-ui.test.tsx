import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import './i18n';
import { QuickAdd } from './pages/QuickAdd';
import { ToastProvider } from './toast';

const ACCOUNTS = [
  { id: 'a1', name: 'Cash', currency: 'ILS', valuationMode: 'transactions', isArchived: false },
  { id: 'a2', name: 'Bank', currency: 'JOD', valuationMode: 'transactions', isArchived: false },
];

function mockFetch(capture: { body?: unknown }) {
  return vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    const u = String(url);
    if (u.endsWith('/auth/csrf'))
      return new Response(JSON.stringify({ csrfToken: 'tok' }), { status: 200 });
    if (u.includes('/currencies'))
      return new Response(
        JSON.stringify([
          { code: 'ILS', minorUnit: 2 },
          { code: 'JOD', minorUnit: 3 },
        ]),
        { status: 200 },
      );
    if (u.includes('/accounts')) return new Response(JSON.stringify(ACCOUNTS), { status: 200 });
    if (u.endsWith('/transactions') && init?.method === 'POST') {
      capture.body = JSON.parse(String(init.body));
      return new Response(JSON.stringify({ id: 't1' }), { status: 201 });
    }
    return new Response(JSON.stringify([]), { status: 200 });
  });
}

const renderUi = (capture: { body?: unknown }) => {
  vi.stubGlobal('fetch', mockFetch(capture));
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <ToastProvider>
        <QuickAdd />
      </ToastProvider>
    </QueryClientProvider>,
  );
};

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('QuickAdd (#389)', () => {
  it('opens on the q key, shows the parsed preview, then saves it', async () => {
    const capture: { body?: unknown } = {};
    renderUi(capture);
    fireEvent.keyDown(window, { key: 'q' });
    const input = await screen.findByLabelText('Quick add text');
    fireEvent.change(input, { target: { value: 'coffee 12 ils' } });
    // the preview must be visible before Save works
    await screen.findByTestId('qa-preview');
    const save = screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement;
    expect(save.disabled).toBe(false);
    fireEvent.click(save);
    await waitFor(() => expect(capture.body).toBeTruthy());
    expect(capture.body).toMatchObject({
      accountId: 'a1',
      amount: '-1200',
      kind: 'standard',
      description: 'coffee',
    });
  });

  it('never enables Save without a parsed preview', async () => {
    const capture: { body?: unknown } = {};
    renderUi(capture);
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    const input = await screen.findByLabelText('Quick add text');
    fireEvent.change(input, { target: { value: 'just words' } });
    const save = screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement;
    await waitFor(() => expect(screen.queryByTestId('qa-preview')).toBeNull());
    expect(save.disabled).toBe(true);
    expect(capture.body).toBeUndefined();
  });

  it('only offers accounts in the parsed currency', async () => {
    const capture: { body?: unknown } = {};
    renderUi(capture);
    fireEvent.keyDown(window, { key: 'q' });
    const input = await screen.findByLabelText('Quick add text');
    fireEvent.change(input, { target: { value: 'taxi 2.750 jod' } });
    await screen.findByTestId('qa-preview');
    const select = screen.getByLabelText('Account') as HTMLSelectElement;
    await waitFor(() => expect(select.options.length).toBe(1));
    expect(select.options[0]!.textContent).toBe('Bank');
  });
});
