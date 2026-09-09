import { fileURLToPath, URL } from 'node:url'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  server: {
    proxy: {
      '/api': {
        target: 'http://localhost:3000',
        changeOrigin: true,
      },
    },
  },
  // NOTE (perf audit 2026-09-09): manualChunks vendor splitting was tried
  // and reverted. Forcing firebase/react into their own chunks grew first
  // load from ~1192 kB to ~1257 kB (+65 kB chunking overhead, measured via
  // `npm run build`) without fixing the >500 kB warning — the Firebase
  // Firestore SDK (~550 kB, pulled in by src/lib/firebase.ts with
  // persistentLocalCache at startup) legitimately has to load before first
  // paint, and all routes are already lazy() + Suspense split. Revisit only
  // if firebase usage can be deferred past the login screen.
})