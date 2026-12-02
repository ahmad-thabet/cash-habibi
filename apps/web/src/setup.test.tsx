import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from '@tanstack/react-router';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import './i18n';
import { resetCsrf } from './api';
import { SetupPage } from './pages/Setup';

// #351: with setup complete, the page says so and links to sign in instead of asking for a token.
function renderSetup(complete: boolean) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string | URL | Request) => {
      const u = String(url);
      if (u.endsWith('/auth/setup-status'))
        return new Response(JSON.stringify({ complete }), { status: 200 });
      return new Response(JSON.stringify({}), { status: 200 });
    }),
  );
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const root = createRootRoute();
  const router = createRouter({
    history: createMemoryHistory({ initialEntries: ['/setup'] }),
    routeTree: root.addChildren([
      createRoute({ getParentRoute: () => root, path: '/setup', component: SetupPage }),
      createRoute({ getParentRoute: () => root, path: '/login', component: () => null }),
    ]),
  });
  return render(
    <QueryClientProvider client={qc}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
}

describe('SetupPage (#351)', () => {
  beforeEach(() => resetCsrf());
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('shows the form while setup is open', async () => {
    renderSetup(false);
    expect(await screen.findByLabelText(/Setup token/)).toBeTruthy();
    expect(screen.queryByText('Setup is already complete.')).toBeNull();
  });

  it('shows the done state and a sign-in link once setup is complete', async () => {
    renderSetup(true);
    expect(await screen.findByText('Setup is already complete.')).toBeTruthy();
    expect(screen.queryByLabelText(/Setup token/)).toBeNull();
    expect(screen.getByRole('link', { name: 'Already set up? Sign in' })).toBeTruthy();
  });
});
