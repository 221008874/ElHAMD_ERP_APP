import { test, expect } from '@playwright/test';
import { USERS, login } from './helpers';

/**
 * Section toggles are asserted inside the sidebar only. The dashboard also
 * renders quick-action cards whose accessible name starts with the same word
 * (e.g. "ا المشتريات طلبات الشراء ..."), so an unscoped
 * getByRole('button', { name }) is ambiguous once /dashboard actually renders.
 */
function sidebarSection(page: import('@playwright/test').Page, name: string) {
  return page.locator('#app-sidebar').getByRole('button', { name, exact: true });
}

test.describe('RBAC scoping', () => {
  test('procurement officer sees only procurement scope', async ({ page }) => {
    await login(page, USERS.officer);
    await expect(page.getByText('مرحباً بعودتك، Procurement Officer')).toBeVisible();

    await expect(sidebarSection(page, 'المشتريات')).toBeVisible();
    await expect(page.getByRole('link', { name: 'الموردون' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'المنتجات' })).toBeVisible();

    await expect(sidebarSection(page, 'المخزون')).not.toBeVisible();
    await expect(sidebarSection(page, 'الإنتاج')).not.toBeVisible();
    await expect(page.getByRole('link', { name: 'العملاء' })).not.toBeVisible();
    await expect(page.getByRole('link', { name: 'المستودعات' })).not.toBeVisible();
    await expect(page.getByRole('link', { name: 'الأماكن' })).not.toBeVisible();
  });

  test('inventory clerk sees only inventory scope', async ({ page }) => {
    await login(page, USERS.clerk);
    await expect(page.getByText('مرحباً بعودتك، Inventory Clerk')).toBeVisible();

    await expect(sidebarSection(page, 'المخزون')).toBeVisible();
    await expect(page.getByRole('link', { name: 'المنتجات' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'المستودعات' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'الأماكن' })).toBeVisible();

    await expect(sidebarSection(page, 'المشتريات')).not.toBeVisible();
    await expect(sidebarSection(page, 'الإنتاج')).not.toBeVisible();
    await expect(page.getByRole('link', { name: 'الموردون' })).not.toBeVisible();
    await expect(page.getByRole('link', { name: 'العملاء' })).not.toBeVisible();
  });
});
