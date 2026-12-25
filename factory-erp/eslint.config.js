import js from '@eslint/js'
import globals from 'globals'
import reactHooks from 'eslint-plugin-react-hooks'
import reactRefresh from 'eslint-plugin-react-refresh'
import tseslint from 'typescript-eslint'
import { defineConfig, globalIgnores } from 'eslint/config'

export default defineConfig([
  // The nested `factory-erp/` subtree is a tracked mirror copy of the repo
  // (its own tsconfig at `factory-erp/tsconfig.json`). Without an ignore,
  // the typescript-eslint parser sees two candidate TSConfigRootDirs and
  // fails every file it touches with "No tsconfigRootDir was set".
  globalIgnores(['dist', 'factory-erp']),
  {
    files: ['**/*.{ts,tsx}'],
    extends: [
      js.configs.recommended,
      tseslint.configs.recommended,
      reactHooks.configs.flat.recommended,
      reactRefresh.configs.vite,
    ],
    languageOptions: {
      globals: globals.browser,
    },
    rules: {
      // React Hook Form's watch()/useFieldArray are not memoizable by design;
      // the compiler-analysis rule is pure noise on the forms in this app.
      'react-hooks/incompatible-library': 'off',
      // Underscore-prefixed params (e.g. _userId, _userEmail) are intentionally unused
      // callback arguments; silence them across the codebase.
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }],
    },
  },
  {
    // TanStack Router route files legitimately export components, loaders,
    // search-params types and the route tree together.
    files: ['src/app/routes/**/*.{ts,tsx}'],
    rules: {
      'react-refresh/only-export-components': 'off',
    },
  },
  {
    files: ['src/components/ui/**/*.{ts,tsx}'],
    rules: {
      'react-refresh/only-export-components': 'off',
    },
  },
  {
    // Test files use `as any` and mock functions extensively; silence the
    // type-safety rules that flag those patterns as errors.
    files: ['**/__tests__/**/*.test.{ts,tsx}', '**/*.test.{ts,tsx}'],
    rules: {
      '@typescript-eslint/no-explicit-any': 'off',
      '@typescript-eslint/no-unsafe-function-type': 'off',
      '@typescript-eslint/no-unused-vars': 'off',
    },
  },
])
