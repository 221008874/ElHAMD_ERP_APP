import { defineConfig } from 'vitest/config';

const EMULATOR_TESTS = [
  'src/services/__tests__/SecurityRules.test.ts',
  'src/services/__tests__/SalesConfirm.rules.test.ts',
];

const shared = {
  environment: 'jsdom' as const,
  setupFiles: ['src/tests/accessibility.setup.ts'],
  globals: true,
};

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          ...shared,
          name: 'unit',
          include: ['src/**/*.test.ts', 'src/**/*.test.tsx'],
          exclude: [...EMULATOR_TESTS, '**/node_modules/**'],
        },
      },
      {
        test: {
          ...shared,
          name: 'emulator',
          include: EMULATOR_TESTS,
          fileParallelism: false,
          testTimeout: 60000,
          hookTimeout: 60000,
        },
      },
    ],
  },
});
