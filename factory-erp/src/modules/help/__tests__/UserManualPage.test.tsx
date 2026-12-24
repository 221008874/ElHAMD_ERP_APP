import { render, screen, cleanup } from '@testing-library/react';
import { axe, toHaveNoViolations } from 'jest-axe';
import UserManualPage from '../pages/UserManualPage';
import { describe, test, beforeEach, afterEach, vi } from 'vitest';
import '@testing-library/jest-dom';

expect.extend(toHaveNoViolations);

const markdown = '# دليل المستخدم\n\n## قسم البداية\n\nنص تجريبي للدليل.';

beforeEach(() => {
  cleanup();
  // jsdom has no IntersectionObserver (used by the manual's scroll spy).
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => ({ ok: true, text: async () => markdown })),
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('UserManualPage (firebase-free)', () => {
  test('loads and renders the manual without backend', async () => {
    render(<UserManualPage />);
    expect(await screen.findByRole('heading', { name: 'دليل المستخدم' })).toBeInTheDocument();
    expect(fetch).toHaveBeenCalledWith('/docs/USER_GUIDE_AR.md');
  });

  test('loaded manual passes axe checks', async () => {
    const { container } = render(<UserManualPage />);
    await screen.findByRole('heading', { name: 'دليل المستخدم' });
    const results = await axe(container);
    expect(results).toHaveNoViolations();
  });
});
