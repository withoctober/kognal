import { createRouter } from '@tanstack/react-router'
import {
  QueryClient,
  QueryClientProvider,
  QueryCache,
} from '@tanstack/react-query'
import { routeTree } from './routeTree.gen'

export function getRouter() {
  let checkingAuth: Promise<void> | null = null
  const client = new QueryClient({
    queryCache: new QueryCache({
      onError: () => {
        if (
          typeof window === 'undefined' ||
          location.pathname.startsWith('/share/') ||
          checkingAuth
        )
          return
        checkingAuth = import('./api/auth')
          .then(({ getAccount }) => getAccount())
          .then((account) => {
            if (!account)
              window.location.replace(
                '/login?next=' +
                  encodeURIComponent(location.pathname + location.search),
              )
          })
          .catch(() => {})
          .finally(() => {
            checkingAuth = null
          })
      },
    }),
    defaultOptions: { queries: { retry: 1, staleTime: 10000 } },
  })
  return createRouter({
    routeTree,
    Wrap: ({ children }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
    scrollRestoration: true,
  })
}
declare module '@tanstack/react-router' {
  interface Register {
    router: ReturnType<typeof getRouter>
  }
}
