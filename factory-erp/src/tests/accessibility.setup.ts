import { toHaveNoViolations } from 'jest-axe';
import { expect, beforeEach, afterEach } from 'vitest';
import { cleanup } from '@testing-library/react';

expect.extend(toHaveNoViolations);

// Global test setup for accessibility
beforeEach(() => {
  cleanup();
});

afterEach(() => {
  cleanup();
});