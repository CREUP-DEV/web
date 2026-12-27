import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

const fromRoot = (path: string) => fileURLToPath(new URL(path, import.meta.url))

// Plain Vitest, no Nuxt runtime: tests import modules directly. The one auto-import the server
// code under test relies on, `useRuntimeConfig`, is set by each test that needs it.
export default defineConfig({
  resolve: {
    alias: {
      '~~': fromRoot('./'),
      '@@': fromRoot('./'),
      '~': fromRoot('./app'),
      '@': fromRoot('./app'),
    },
  },
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
    // A cold first import (drizzle, better-auth) can pass the 5 s / 10 s defaults on a busy machine.
    testTimeout: 20_000,
    hookTimeout: 30_000,
    restoreMocks: true,
    unstubEnvs: true,
    unstubGlobals: true,
  },
})
