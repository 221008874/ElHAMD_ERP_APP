import { test, expect } from '@playwright/test';
import { USERS, login } from './helpers';

test.describe('Auth flows', () => {
  test('logs in as admin and lands on dashboard', async ({ page }) => {
    await login(page, USERS.admin);
    await expect(page.getByText(USERS.admin.displayName).first()).toBeVisible();
  });

  test('rejects wrong credentials', async ({ page }) => {
    await page.goto('/auth/login');
    await page.getByLabel('البريد الإلكتروني', { exact: true }).fill(USERS.admin.email);
    await page.getByLabel('كلمة المرور', { exact: true }).fill('wrong-password');
    await page.getByRole('button', { name: 'تسجيل الدخول' }).click();

    await expect(page.getByRole('alert').first()).toBeVisible();
    await expect(page).toHaveURL(/\/auth\/login$/);
  });

  test('redirects unauthenticated visitors to login', async ({ page }) => {
    await page.goto('/dashboard');
    await page.waitForURL('**/auth/login');
  });

  test('denies module access without permission', async ({ page }) => {
    await login(page, USERS.officer);
    await page.goto('/quality/dashboard');
    await page.waitForURL('**/dashboard');
    await expect(page.getByRole('heading', { level: 1, name: 'أولويات المصنع اليوم' })).toBeVisible();
  });
});
