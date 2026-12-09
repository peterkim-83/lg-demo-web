import { lazy, Suspense, type ReactNode } from 'react';
import type { RouteObject } from 'react-router';
import AppLayout from './appLayout';

const Uc7StudioPage = lazy(() => import('./pages/Uc7StudioPage'));
const NotFound = lazy(() => import('./pages/NotFound'));
const AccountSearch = lazy(() => import('./pages/AccountSearch'));
const AccountObjectDetail = lazy(() => import('./pages/AccountObjectDetailPage'));

function withSuspense(node: ReactNode) {
  return (
    <Suspense fallback={<div className="p-6 text-sm text-slate-500">Loading view...</div>}>
      {node}
    </Suspense>
  );
}

export const routes: RouteObject[] = [
  {
    path: "/",
    element: <AppLayout />,
    children: [
      {
        index: true,
        element: withSuspense(<Uc7StudioPage />),
        handle: { showInNavigation: true, label: "LG B2B A2UI Studio" }
      },
      {
        path: '*',
        element: withSuspense(<NotFound />)
      },
      {
        path: "accounts/:recordId",
        element: withSuspense(<AccountObjectDetail />)
      },
      {
        path: "accounts",
        element: withSuspense(<AccountSearch />),
        handle: { showInNavigation: true, label: "Accounts" }
      }
    ]
  }
];
