import { defineConfig } from 'vite'
import { tanstackStart } from '@tanstack/react-start/plugin/vite'
import { nitro } from 'nitro/vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import icons from 'unplugin-icons/vite'

export default defineConfig({
  resolve: { tsconfigPaths: true },
  plugins: [
    tailwindcss(),
    icons({
      compiler: 'raw',
      iconCustomizer(_, __, props) {
        props.xmlns = 'http://www.w3.org/2000/svg'
        props['xmlns:xlink'] = 'http://www.w3.org/1999/xlink'
      },
    }),
    tanstackStart(),
    nitro({
      plugins: [
        './src/server/replays/cleanup.server.ts',
        './src/server/integration-accounts.server.ts',
        './src/server/alerts-worker.server.ts',
      ],
      routeRules: {
        '/**': {
          headers: {
            'x-content-type-options': 'nosniff',
            'x-frame-options': 'DENY',
            'referrer-policy': 'strict-origin-when-cross-origin',
            'permissions-policy': 'camera=(), microphone=(), geolocation=()',
          },
        },
        '/sdk/tracker.js': {
          headers: { 'cache-control': 'public, max-age=3600' },
        },
        '/sdk/tracker.lite.js': {
          headers: { 'cache-control': 'public, max-age=3600' },
        },
      },
    }),
    react(),
  ],
})
