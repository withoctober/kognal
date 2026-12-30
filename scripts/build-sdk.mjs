import { build } from 'vite'
for (const lite of [false, true]) {
  await build({
    configFile: false,
    publicDir: false,
    define: { __LITE__: JSON.stringify(lite) },
    build: {
      outDir: 'public/sdk',
      emptyOutDir: !lite,
      target: 'es2020',
      lib: {
        entry: 'src/sdk/tracker.ts',
        name: 'Kognaltracker',
        formats: ['iife'],
      },
      rolldownOptions: {
        output: {
          // Keep recorder and vitals initialization lazy inside the single file.
          codeSplitting: false,
          entryFileNames: lite ? 'tracker.lite.js' : 'tracker.js',
        },
      },
    },
  })
}
