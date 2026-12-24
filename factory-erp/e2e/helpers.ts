import { expect, type Page } from '@playwright/test';

export const USERS = {
  owner: { email: 'owner@factory.local', password: 'owner123!', displayName: 'Factory Owner' },
  admin: { email: 'admin@factory.local', password: 'admin123!', displayName: 'Admin User' },
  clerk: { email: 'inventory@factory.local', password: 'inv123!', displayName: 'Inventory Clerk' },
  officer: { email: 'procurement@factory.local', password: 'proc123!', displayName: 'Procurement Officer' },
} as const;

export type TestUser = (typeof USERS)[keyof typeof USERS];

export async function login(page: Page, user: TestUser): Promise<void> {
  await page.goto('/auth/login');
  await page.getByLabel('البريد الإلكتروني', { exact: true }).fill(user.email);
  // `exact` matters: the password field's own label is "كلمة المرور", and the
  // show/hide toggle's aria-label ("إظهار كلمة المرور") CONTAINS it, so a
  // substring match resolves to two elements and Playwright's strict mode
  // aborts before any flow runs.
  await page.getByLabel('كلمة المرور', { exact: true }).fill(user.password);
  await page.getByRole('button', { name: 'تسجيل الدخول' }).click();
  await page.waitForURL('**/dashboard', { timeout: 15_000 });
  await expect(page.getByRole('heading', { level: 1, name: 'أولويات المصنع اليوم' })).toBeVisible();
}

export async function expectHeading(page: Page, name: string): Promise<void> {
  await expect(page.getByRole('heading', { level: 1, name })).toBeVisible({ timeout: 15_000 });
}

export function uniqueSuffix(): string {
  return Date.now().toString().slice(-8);
}
