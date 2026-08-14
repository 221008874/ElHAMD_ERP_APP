import { test, expect } from '@playwright/test';
import { USERS, login } from './helpers';

test.describe('RBAC scoping', () => {
  test('procurement officer sees only procurement scope', async ({ page }) => {
    await login(page, USERS.officer);
    await expect(page.getByText('مرحباً بعودتك، Procurement Officer')).toBeVisible();

    await expect(page.getByRole('button', { name: 'المشتريات' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'الموردون' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'المنتجات' })).toBeVisible();

    await expect(page.getByRole('button', { name: 'المخزون' })).not.toBeVisible();
    await expect(page.getByRole('button', { name: 'الإنتاج' })).not.toBeVisible();
    await expect(page.getByRole('link', { name: 'العملاء' })).not.toBeVisible();
    await expect(page.getByRole('link', { name: 'المستودعات' })).not.toBeVisible();
    await expect(page.getByRole('link', { name: 'الأماكن' })).not.toBeVisible();
  });

  test('inventory clerk sees only inventory scope', async ({ page }) => {
    await login(page, USERS.clerk);
    await expect(page.getByText('مرحباً بعودتك، Inventory Clerk')).toBeVisible();

    await expect(page.getByRole('button', { name: 'المخزون' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'المنتجات' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'المستودعات' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'الأماكن' })).toBeVisible();

    await expect(page.getByRole('button', { name: 'المشتريات' })).not.toBeVisible();
    await expect(page.getByRole('button', { name: 'الإنتاج' })).not.toBeVisible();
    await expect(page.getByRole('link', { name: 'الموردون' })).not.toBeVisible();
    await expect(page.getByRole('link', { name: 'العملاء' })).not.toBeVisible();
  });
});
