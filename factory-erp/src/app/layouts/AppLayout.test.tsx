import { render, screen, cleanup } from '@testing-library/react';
import { axe, toHaveNoViolations } from 'jest-axe';
import { MemoryRouter } from 'react-router-dom';
import { AppLayout } from './AppLayout';
import { describe, test, beforeEach, afterEach, vi } from 'vitest';
import '@testing-library/jest-dom';

expect.extend(toHaveNoViolations);

// Avoid firebase init at import time.
vi.mock('../../stores/authStore', () => ({
  useAuthStore: () => ({ user: null, hasPermission: () => false }),
}));

vi.mock('../components/NotificationBell', () => ({
  NotificationBell: () => null,
}));

beforeEach(() => {
  cleanup();
});

afterEach(() => {
  cleanup();
});

function renderLayout() {
  return render(
    <MemoryRouter initialEntries={['/']}>
      <AppLayout />
    </MemoryRouter>,
  );
}

describe('AppLayout accessibility', () => {
  test('passes axe checks', async () => {
    renderLayout();
    const results = await axe(document.body);
    expect(results).toHaveNoViolations();
  });

  test('skip link targets the main content region', () => {
    renderLayout();
    const skip = screen.getByRole('link', { name: 'تخطي إلى المحتوى الرئيسي' });
    expect(skip).toHaveAttribute('href', '#main-content');
    const target = document.getElementById('main-content');
    expect(target).not.toBeNull();
    expect(target).toHaveAttribute('tabindex', '-1');
  });

  test('main landmark is present', () => {
    renderLayout();
    expect(screen.getByRole('main')).toBeInTheDocument();
  });
});
