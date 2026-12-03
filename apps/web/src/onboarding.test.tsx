import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import './i18n';
import { Onboarding } from './pages/Onboarding';
import { ToastProvider } from './toast';

const ME_NEW = {
  id: 'u1',
  email: 'a@b.c',
  displayName: null,
  baseCurrency: 'JOD',
  locale: 'en',
  timezone: 'Asia/Amman',
  weekendDays: [5, 6],
  weekStartsOn: 0,
  onboardedAt: null,
};

function mockFetch(calls: { method?: string; url: string; body?: unknown }[], accounts: unknown[]) {
  return vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    const u = String(url);
    const method = init?.method ?? 'GET';
    if (u.endsWith('/auth/csrf'))
      return new Response(JSON.stringify({ csrfToken: 'tok' }), { status: 200 });
    if (u.endsWith('/me') && method === 'GET')
      return new Response(JSON.stringify(ME_NEW), { status: 200 });
    if (u.includes('/currencies') && method === 'GET')
      return new Response(
        JSON.stringify([
          { code: 'JOD', name: 'Jordanian dinar', symbol: null, minorUnit: 3 },
          { code: 'ILS', name: 'Israeli new shekel', symbol: null, minorUnit: 2 },
        ]),
        { status: 200 },
      );
    if (u.includes('/accounts') && method === 'GET')
      return new Response(JSON.stringify(accounts), { status: 200 });
    if (method !== 'GET')
      calls.push({ method, url: u, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    if (u.endsWith('/me') && method === 'PATCH')
      return new Response(JSON.stringify({ ...ME_NEW, onboardedAt: 'now' }), { status: 200 });
    if (u.endsWith('/accounts') && method === 'POST')
      return new Response(JSON.stringify({ id: 'a1' }), { status: 201 });
    return new Response(JSON.stringify({}), { status: 200 });
  });
}

const renderUi = (calls: { method?: string; url: string; body?: unknown }[], accounts: unknown[] = []) => {
  vi.stubGlobal('fetch', mockFetch(calls, accounts));
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <ToastProvider>
        <Onboarding />
      </ToastProvider>
    </QueryClientProvider>,
  );
};

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('Onboarding (#391)', () => {
  it('shows for a brand-new user and finishes with account + onboarded patch', async () => {
    const calls: { method?: string; url: string; body?: unknown }[] = [];
    renderUi(calls);
    const name = await screen.findByPlaceholderText('e.g. Cash');
    fireEvent.change(name, { target: { value: 'Wallet' } });
    fireEvent.click(screen.getByRole('button', { name: 'Get started' }));
    await waitFor(() => expect(calls.some((c) => c.url.endsWith('/accounts'))).toBe(true));
    const patch = calls.find((c) => c.url.endsWith('/me'));
    expect(patch?.body).toMatchObject({ onboarded: true, baseCurrency: 'JOD' });
    const acc = calls.find((c) => c.url.endsWith('/accounts'));
    expect(acc?.body).toMatchObject({ name: 'Wallet', currency: 'JOD', type: 'cash' });
  });

  it('adds demo data only when the box is checked', async () => {
    const calls: { method?: string; url: string; body?: unknown }[] = [];
    renderUi(calls);
    const name = await screen.findByPlaceholderText('e.g. Cash');
    fireEvent.change(name, { target: { value: 'Wallet' } });
    fireEvent.click(screen.getByRole('checkbox', { name: /demo data/i }));
    fireEvent.click(screen.getByRole('button', { name: 'Get started' }));
    await waitFor(() => expect(calls.some((c) => c.url.endsWith('/demo-data'))).toBe(true));
  });

  it('skip only marks onboarding done', async () => {
    const calls: { method?: string; url: string; body?: unknown }[] = [];
    renderUi(calls);
    fireEvent.click(await screen.findByRole('button', { name: 'Skip' }));
    await waitFor(() => expect(calls.some((c) => c.url.endsWith('/me'))).toBe(true));
    expect(calls.find((c) => c.url.endsWith('/me'))?.body).toEqual({ onboarded: true });
    expect(calls.some((c) => c.url.endsWith('/accounts'))).toBe(false);
  });

  it('stays hidden when the user already has accounts', async () => {
    const calls: { method?: string; url: string; body?: unknown }[] = [];
    renderUi(calls, [{ id: 'a9', name: 'Cash', currency: 'JOD' }]);
    await waitFor(() => expect(screen.queryByText('Welcome! A 30-second setup')).toBeNull());
  });
});
