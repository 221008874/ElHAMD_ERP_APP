import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..');

export default defineConfig({
  root: repoRoot,
  resolve: { alias: { '@': resolve(repoRoot, 'src') } },
  test: {
    name: 'audit',
    environment: 'jsdom',
    globals: true,
    setupFiles: ['audit/lib/netpatch.ts'],
    include: ['audit/**/*.test.ts'],
    fileParallelism: false,
    testTimeout: 120000,
    hookTimeout: 120000,
    env: {
      VITE_FIREBASE_API_KEY: 'audit-fake-key',
      VITE_FIREBASE_AUTH_DOMAIN: 'elhamd-erp-b755a.firebaseapp.com',
      VITE_FIREBASE_PROJECT_ID: 'elhamd-erp-b755a',
      VITE_FIREBASE_STORAGE_BUCKET: 'elhamd-erp-b755a.appspot.com',
      VITE_FIREBASE_MESSAGING_SENDER_ID: '000000000000',
      VITE_FIREBASE_APP_ID: '1:000000000000:web:audit',
      VITE_USE_EMULATORS: 'true',
      FIRESTORE_EMULATOR_HOST: '127.0.0.1:8081',
      FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:9099',
    },
  },
});
