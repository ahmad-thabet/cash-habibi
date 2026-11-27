import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import {
  Navigate,
  RouterProvider,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
} from '@tanstack/react-router';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { useTranslation } from 'react-i18next';
import { fetchMe } from './api';
import './i18n';
import './index.css';
import { HomePage } from './pages/Home';
import { LoginPage } from './pages/Login';
import { SetupPage } from './pages/Setup';

const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: false, staleTime: 30_000 } },
});

function Protected() {
  const { t } = useTranslation();
  const me = useQuery({ queryKey: ['me'], queryFn: fetchMe });
  if (me.isPending) return <p className="p-6">{t('loading')}</p>;
  if (!me.data) return <Navigate to="/login" />;
  return <HomePage user={me.data} />;
}

const root = createRootRoute({ component: Outlet });
const routeTree = root.addChildren([
  createRoute({ getParentRoute: () => root, path: '/', component: Protected }),
  createRoute({ getParentRoute: () => root, path: '/login', component: LoginPage }),
  createRoute({ getParentRoute: () => root, path: '/setup', component: SetupPage }),
]);
const router = createRouter({ routeTree });

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  </StrictMode>,
);
