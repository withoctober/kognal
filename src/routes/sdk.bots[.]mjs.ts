import { createFileRoute } from '@tanstack/react-router'
import { readFile } from 'node:fs/promises'

export const Route = createFileRoute('/sdk/bots.mjs')({
  server: {
    handlers: {
      GET: async () =>
        new Response(await readFile('scripts/kognal-bots.mjs', 'utf8'), {
          headers: {
            'Cache-Control':'no-store',
            'Content-Type': 'text/javascript; charset=utf-8',
            'Content-Disposition': 'attachment; filename="kognal-bots.mjs"',
          },
        }),
    },
  },
})
