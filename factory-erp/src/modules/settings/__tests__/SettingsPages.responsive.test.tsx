/**
 * Settings-page responsive / a11y regressions.
 *
 *  - The primary action of `NotificationsPage` was the FIRST CHILD of
 *    `EntityPageLayout` instead of its `actions` slot, so "تعليم الكل كمقروء"
 *    rendered orphaned below the header — the same defect `RolesPage` had.
 *  - `GeneralSettingsPage` passed NATIVE-INPUT classes to `SelectField`'s
 *    `className`, which now lands on the CONTAINER. That styled the wrapper as
 *    if it were a control while the trigger kept its own border and padding —
 *    a doubled border. They belong on `triggerClassName`.
 *  - The same page wrapped its actions in a non-wrapping `flex gap-3`, and its
 *    `h1` carried `tracking-tight`, which degrades Arabic glyph joins.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, cleanup } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createElement, type ReactNode } from 'react';
import '@testing-library/jest-dom';

const service = vi.hoisted(() => ({
  getByUserPage: vi.fn(),
  getUnreadCount: vi.fn(),
  markAsRead: vi.fn(),
  markAllAsRead: vi.fn(),
}));

vi.mock('../../../services/NotificationService', () => ({
  notificationService: service,
  NOTIFICATION_PAGE_SIZE: 20,
  NOTIFICATION_BELL_LIMIT: 10,
}));

const settingsService = vi.hoisted(() => ({
  getGeneralSettings: vi.fn(),
  saveGeneralSettings: vi.fn(),
}));

vi.mock('../../../services/SettingsService', () => ({ settingsService }));

vi.mock('../../../services/AuthService', () => ({
  authService: { updateProfile: vi.fn(), getCurrentUser: vi.fn(), changePassword: vi.fn() },
}));

const warehouses = vi.hoisted(() => ({ listActive: vi.fn(), getById: vi.fn() }));
vi.mock('../../../services/WarehousesService', () => ({ warehousesService: warehouses }));

vi.mock('../../../stores/authStore', () => ({
  useAuthStore: () => ({
    user: { firebaseUid: 'alice', firebaseUser: { uid: 'alice' } },
    hasPermission: () => true,
    setUser: vi.fn(),
  }),
}));

const NotificationsPage = (await import('../pages/NotificationsPage')).default;
const GeneralSettingsPage = (await import('../pages/GeneralSettingsPage')).default;

function renderNotifications() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  const wrapper = ({ children }: { children: ReactNode }) =>
    createElement(QueryClientProvider, { client }, children);
  return render(createElement(NotificationsPage), { wrapper });
}

function renderGeneralSettings() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  const wrapper = ({ children }: { children: ReactNode }) =>
    createElement(QueryClientProvider, { client }, children);
  return render(createElement(GeneralSettingsPage), { wrapper });
}

beforeEach(() => {
  vi.clearAllMocks();
  service.getByUserPage.mockResolvedValue({
    data: [{
      id: 'n1', title: 'تنبيه', message: 'رسالة', type: 'info', isRead: false,
      createdAt: { toDate: () => new Date('2026-06-01') },
    }],
    hasMore: false,
    lastCursor: undefined,
  });
  service.getUnreadCount.mockResolvedValue(1);
  settingsService.getGeneralSettings.mockResolvedValue({
    companyName: 'شركة',
    contactEmail: 'a@b.com',
    address: '',
    allowNegativeStock: false,
    expiryAlertDays: 30,
    cycleCountDays: { A: 30, B: 90, C: 180 },
  });
  warehouses.listActive.mockResolvedValue({
    data: [{ id: 'wh-1', code: 'WH-001', name: 'المستودع الرئيسي', address: { city: 'الرياض' } }],
    hasMore: false,
  });
});

afterEach(() => cleanup());

describe('NotificationsPage layout', () => {
  it('passes "mark all read" to the layout actions slot, not as an orphaned first child', async () => {
    renderNotifications();

    const markAll = await screen.findByRole('button', { name: 'تحديد الكل كمقروء' });
    const heading = screen.getByRole('heading', { level: 1 });

    // The smallest ancestor containing BOTH the page title and the button is
    // the `PageHeader` — only possible via the `actions` slot.
    let headerBlock: HTMLElement | null = heading;
    while (headerBlock && !headerBlock.contains(markAll)) headerBlock = headerBlock.parentElement;
    expect(headerBlock).not.toBeNull();
    // Before: it was the layout's first child, i.e. inside the content column
    // that also holds the notification list.
    expect(headerBlock!.contains(await screen.findByText('تنبيه'))).toBe(false);
  });

  it('gives every notification action a real hit area and a focus ring', async () => {
    renderNotifications();
    const markRead = await screen.findByRole('button', { name: 'تحديد كمقروء' });

    expect(markRead.className).toContain('min-h-[44px]');
    expect(markRead.className).toContain('focus-visible:ring-2');

    // The row of two links wraps rather than overflowing at 320px.
    expect(markRead.parentElement!.className).toContain('flex-wrap');
  });
});

describe('GeneralSettingsPage form geometry', () => {
  it('puts the native-input classes on the picker TRIGGER, not the container (C22)', async () => {
    const { container } = renderGeneralSettings();

    const trigger = await waitFor(() => {
      const el = container.querySelector<HTMLButtonElement>('button[aria-haspopup="listbox"]');
      expect(el).not.toBeNull();
      return el!;
    });

    // The input classes live on the button…
    expect(trigger.className).toContain('h-10');
    expect(trigger.className).toContain('border-light-outline-variant');
    expect(trigger.className).toContain('px-3');

    // …and the wrapper carries layout only. Before the fix the wrapper was
    // styled as a control AND the trigger kept its own border: two borders.
    const wrapper = trigger.parentElement!;
    expect(wrapper.className).not.toContain('border-light-outline-variant');
    expect(wrapper.className).not.toContain('px-3');
  });

  it('gives the warehouse picker an accessible name (F5)', async () => {
    renderGeneralSettings();
    // The surrounding <Field> label points at the hidden native <select>
    // (`<id>-native`), so the trigger itself needs its own name.
    expect(await screen.findByRole('button', { name: 'المخزن الافتراضي' })).toBeInTheDocument();
  });

  it('wraps the submit row so two Arabic buttons can reflow at 320px', async () => {
    renderGeneralSettings();
    const save = await screen.findByRole('button', { name: 'حفظ الإعدادات' });
    expect(save.parentElement!.className).toContain('flex-wrap');
    expect(save.className).toContain('whitespace-nowrap');
  });

  it('never applies negative letter-spacing to an Arabic heading', async () => {
    renderGeneralSettings();
    const heading = await screen.findByRole('heading', { level: 1, name: 'الإعدادات العامة' });
    expect(heading.className).not.toContain('tracking-tight');
  });
});
