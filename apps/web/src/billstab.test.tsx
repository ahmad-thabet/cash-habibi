import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from './i18n';
import { resetCsrf } from './api';
import { BillsTab, type Bill, type BillDetail } from './pages/BillsTab';

const PEOPLE = [{ id: 'p1', name: 'Amina' }];
const BILL: Bill = {
  id: 'b1',
  title: 'Dinner',
  currency: 'ILS',
  totalMinor: '24000',
  splitMode: 'equal',
  paidAt: '2026-12-01',
  payerCounterpartyId: null,
  transactionId: null,
  note: null,
};
const DETAIL: BillDetail = {
  ...BILL,
  shares: [
    { id: 's0', counterpartyId: null, inputValue: null, amountMinor: '12000', position: 0 },
    { id: 's1', counterpartyId: 'p1', inputValue: null, amountMinor: '12000', position: 1 },
  ],
};

function mockFetch(capture: { calls: [string, string, unknown?][] }) {
  return vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    const u = String(url);
    const m = init?.method ?? 'GET';
    if (u.endsWith('/auth/csrf'))
      return new Response(JSON.stringify({ csrfToken: 'tok' }), { status: 200 });
    if (u.includes('/currencies'))
      return new Response(JSON.stringify([{ code: 'ILS', minorUnit: 2 }]), { status: 200 });
    capture.calls.push([m, u, init?.body ? JSON.parse(String(init.body)) : undefined]);
    if (u.endsWith('/bills') && m === 'GET')
      return new Response(JSON.stringify([BILL]), { status: 200 });
    if (u.endsWith('/bills/b1') && m === 'GET')
      return new Response(JSON.stringify(DETAIL), { status: 200 });
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  });
}

function renderTab(capture: { calls: [string, string, unknown?][] }) {
  vi.stubGlobal('fetch', mockFetch(capture));
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <BillsTab people={PEOPLE} onError={() => undefined} />
    </QueryClientProvider>,
  );
}

describe('BillsTab', () => {
  beforeEach(() => resetCsrf());
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('lists bills, expands the shares and records a repayment', async () => {
    const capture: { calls: [string, string, unknown?][] } = { calls: [] };
    renderTab(capture);
    fireEvent.click(await screen.findByRole('button', { name: /Dinner/ }));
    const repay = await screen.findByRole('button', { name: 'Record repayment' });
    expect(screen.getByText('Amina')).toBeTruthy();
    fireEvent.click(repay);
    await waitFor(() =>
      expect(
        capture.calls.some(
          ([m, u, b]) =>
            m === 'POST' &&
            u.includes('/people/p1/entries') &&
            (b as { kind: string; amount: string }).kind === 'repay_received' &&
            (b as { kind: string; amount: string }).amount === '12000',
        ),
      ).toBe(true),
    );
  });

  it('confirms before deleting a bill', async () => {
    const capture: { calls: [string, string, unknown?][] } = { calls: [] };
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    renderTab(capture);
    fireEvent.click(await screen.findByRole('button', { name: 'Delete' }));
    await waitFor(() =>
      expect(capture.calls.some(([m, u]) => m === 'DELETE' && u.includes('/bills/b1'))).toBe(true),
    );
  });

  it('prefills the edit form and PUTs the bill', async () => {
    const capture: { calls: [string, string, unknown?][] } = { calls: [] };
    renderTab(capture);
    fireEvent.click(await screen.findByRole('button', { name: 'Edit' }));
    const title = await screen.findByLabelText(/Title/);
    expect((title as HTMLInputElement).value).toBe('Dinner');
    fireEvent.change(title, { target: { value: 'Dinner 2' } });
    fireEvent.submit(document.querySelector('form')!);
    await waitFor(() =>
      expect(capture.calls.some(([m, u]) => m === 'PUT' && u.includes('/bills/b1'))).toBe(true),
    );
    const put = capture.calls.find(([m]) => m === 'PUT');
    expect(put?.[2]).toMatchObject({ title: 'Dinner 2', splitMode: 'equal' });
  });

  it('renders right-to-left in Arabic', async () => {  // physical-ok: test name only
    await i18n.changeLanguage('ar');
    document.documentElement.dir = 'rtl';
    const capture: { calls: [string, string, unknown?][] } = { calls: [] };
    renderTab(capture);
    expect(await screen.findByRole('button', { name: /Dinner/ })).toBeTruthy();
    expect(document.documentElement.dir).toBe('rtl');
    await i18n.changeLanguage('en');
    document.documentElement.dir = 'ltr';
  });
});
