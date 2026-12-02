import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import './i18n';
import { resetCsrf } from './api';
import { BillForm, type BillPrefill } from './pages/BillForm';

const PEOPLE = [
  { id: 'p1', name: 'Amina' },
  { id: 'p2', name: 'Omar' },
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
          { code: 'USD', minorUnit: 2 },
        ]),
        { status: 200 },
      );
    if (u.endsWith('/bills')) {
      capture.body = JSON.parse(String(init?.body));
      return new Response(JSON.stringify({ id: 'b1' }), { status: 201 });
    }
    return new Response(JSON.stringify([]), { status: 200 });
  });
}

function renderForm(capture: { body?: unknown }, prefill?: BillPrefill) {
  vi.stubGlobal('fetch', mockFetch(capture));
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <BillForm people={PEOPLE} open onClose={() => undefined} prefill={prefill} />
    </QueryClientProvider>,
  );
}

describe('BillForm', () => {
  beforeEach(() => resetCsrf());
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('previews equal shares and posts the split', async () => {
    const capture: { body?: unknown } = {};
    renderForm(capture);
    fireEvent.change(await screen.findByLabelText(/Title/), { target: { value: 'Dinner' } });
    fireEvent.change(screen.getByLabelText(/Total/), { target: { value: '240' } });
    fireEvent.click(screen.getByLabelText('Amina'));
    fireEvent.click(screen.getByLabelText('Omar'));
    // 240.00 / 3 participants (self + two), the last absorbs the remainder
    expect((await screen.findAllByText(/80\.00 ILS/)).length).toBe(3);
    fireEvent.click(screen.getByRole('button', { name: 'Create bill' }));
    await waitFor(() => expect(capture.body).toBeTruthy());
    expect(capture.body).toMatchObject({
      title: 'Dinner',
      currency: 'ILS',
      totalMinor: '24000',
      splitMode: 'equal',
      shares: [{ counterpartyId: null }, { counterpartyId: 'p1' }, { counterpartyId: 'p2' }],
    });
  });

  it('blocks submit until at least one person is picked', async () => {
    const capture: { body?: unknown } = {};
    renderForm(capture);
    fireEvent.change(await screen.findByLabelText(/Title/), { target: { value: 'Taxi' } });
    fireEvent.change(screen.getByLabelText(/Total/), { target: { value: '100' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create bill' }));
    expect((await screen.findByRole('alert')).textContent).toContain(
      'Pick at least one person to split with.',
    );
    expect(capture.body).toBeUndefined();
  });

  it('exact mode blocks a mismatched split and posts per-person amounts', async () => {
    const capture: { body?: unknown } = {};
    renderForm(capture);
    fireEvent.change(await screen.findByLabelText(/Title/), { target: { value: 'Taxi' } });
    fireEvent.change(screen.getByLabelText(/Total/), { target: { value: '100' } });
    fireEvent.click(screen.getByLabelText('Exact amounts'));
    fireEvent.click(screen.getByLabelText('Amina'));
    // self 40, amina 30 -> 30.00 remaining, no post
    fireEvent.change(screen.getByLabelText('Amount for You'), { target: { value: '40' } });
    fireEvent.change(screen.getByLabelText('Amount for Amina'), { target: { value: '30' } });
    expect((await screen.findByRole('status')).textContent).toContain('Remaining: 30.00');
    fireEvent.click(screen.getByRole('button', { name: 'Create bill' }));
    expect(capture.body).toBeUndefined();
    // fix the split to 40/60
    fireEvent.change(screen.getByLabelText('Amount for Amina'), { target: { value: '60' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create bill' }));
    await waitFor(() => expect(capture.body).toBeTruthy());
    expect(capture.body).toMatchObject({
      splitMode: 'exact',
      totalMinor: '10000',
      shares: [
        { counterpartyId: null, input: '4000' },
        { counterpartyId: 'p1', input: '6000' },
      ],
    });
  });

  it('percent mode posts basis points once they total 100%', async () => {
    const capture: { body?: unknown } = {};
    renderForm(capture);
    fireEvent.change(await screen.findByLabelText(/Title/), { target: { value: 'Coffee' } });
    fireEvent.change(screen.getByLabelText(/Total/), { target: { value: '10' } });
    fireEvent.click(screen.getByLabelText('Percentages'));
    fireEvent.click(screen.getByLabelText('Omar'));
    fireEvent.change(screen.getByLabelText('Percent for You'), { target: { value: '33.33' } });
    fireEvent.change(screen.getByLabelText('Percent for Omar'), { target: { value: '66.67' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create bill' }));
    await waitFor(() => expect(capture.body).toBeTruthy());
    expect(capture.body).toMatchObject({
      splitMode: 'percent',
      shares: [
        { counterpartyId: null, input: '3333' },
        { counterpartyId: 'p2', input: '6667' },
      ],
    });
  });

  it('paid-by selector posts payerCounterpartyId', async () => {
    const capture: { body?: unknown } = {};
    renderForm(capture);
    fireEvent.change(await screen.findByLabelText(/Title/), { target: { value: 'Taxi' } });
    fireEvent.change(screen.getByLabelText(/Total/), { target: { value: '90' } });
    fireEvent.click(screen.getByLabelText('Amina'));
    fireEvent.click(screen.getByLabelText('Omar'));
    fireEvent.change(screen.getByLabelText('Paid by'), { target: { value: 'p1' } });
    expect(screen.getByText(/Your share becomes a debt to Amina/)).toBeTruthy();
    fireEvent.submit(document.querySelector('form')!);
    await waitFor(() => expect(capture.body).toBeTruthy());
    expect(capture.body).toMatchObject({ payerCounterpartyId: 'p1' });
  });

  it('prefill from a transaction fills the form and posts transactionId', async () => {
    const capture: { body?: unknown } = {};
    renderForm(capture, {
      title: 'Dinner',
      currency: 'ILS',
      totalMinor: '24000',
      paidAt: '2026-12-01',
      transactionId: 'tx1',
    });
    expect((await screen.findByLabelText(/Title/)) as HTMLInputElement).toHaveProperty('value', 'Dinner');
    expect((screen.getByLabelText(/Total/) as HTMLInputElement).value).toBe('240.00');
    fireEvent.click(screen.getByLabelText('Amina'));
    fireEvent.submit(document.querySelector('form')!);
    await waitFor(() => expect(capture.body).toBeTruthy());
    expect(capture.body).toMatchObject({
      transactionId: 'tx1',
      paidAt: '2026-12-01',
      currency: 'ILS',
      totalMinor: '24000',
    });
  });
});
