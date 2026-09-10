import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import { axe, toHaveNoViolations } from 'jest-axe';
import { MemoryRouter } from 'react-router-dom';
import { NotificationBell } from './NotificationBell';
import { describe, test, beforeEach, afterEach, vi } from 'vitest';
import '@testing-library/jest-dom';

expect.extend(toHaveNoViolations);

// Firebase-free: no signed-in user so no service calls fire, and the
// service module itself is stubbed to keep the firebase chain unloaded.
vi.mock('../../stores/authStore', () => ({
  useAuthStore: () => ({ user: null, hasPermission: () => false }),
}));

vi.mock('../../services/NotificationService', () => ({
  notificationService: {
    getUnreadCount: vi.fn(async () => 0),
    getByUser: vi.fn(async () => []),
    markAsRead: vi.fn(),
    markAllAsRead: vi.fn(),
  },
}));

beforeEach(() => {
  cleanup();
});

afterEach(() => {
  cleanup();
});

function renderBell() {
  return render(
    <MemoryRouter initialEntries={['/']}>
      <NotificationBell />
    </MemoryRouter>,
  );
}

describe('NotificationBell accessibility', () => {
  test('passes axe checks', async () => {
    const { container } = renderBell();
    const results = await axe(container);
    expect(results).toHaveNoViolations();
  });

  test('bell trigger is labelled and exposes expanded state', () => {
    renderBell();
    const bell = screen.getByRole('button', { name: 'الإشعارات' });
    expect(bell).toHaveAttribute('aria-expanded', 'false');
    expect(bell).toHaveAttribute('aria-haspopup', 'dialog');
  });

  test('opening shows the labelled notifications dialog', async () => {
    const { container } = renderBell();
    fireEvent.click(screen.getByRole('button', { name: 'الإشعارات' }));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    const results = await axe(container);
    expect(results).toHaveNoViolations();
  });
});
