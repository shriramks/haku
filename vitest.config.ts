import { defineConfig } from 'vitest/config'
import { resolve } from 'path'

export default defineConfig({
  test: {
    environment: 'node',
    // Vercel runs the build (and so these tests) with NODE_ENV=production, which loads React's production build —
    // it has no act(), so every component-interaction test would fail there. Tests always run the development build.
    env: { NODE_ENV: 'test' },
  },
  resolve: {
    alias: {
      '@': resolve(__dirname, '.'),
    },
  },
})
