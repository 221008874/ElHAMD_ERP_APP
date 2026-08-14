import { test, expect } from '@playwright/test';
import { USERS, login, expectHeading, uniqueSuffix } from './helpers';

test.describe('Inventory', () => {
  test('stock levels render seed data', async ({ page }) => {
    await login(page, USERS.admin);
    await page.goto('/inventory/stock-levels');
    await expectHeading(page, 'مستويات المخزون');
    await expect(page.getByText('Steel Sheet A').first()).toBeVisible();
    await expect(page.getByText('Widget X100').first()).toBeVisible();
  });

  test('movements page renders', async ({ page }) => {
    await login(page, USERS.admin);
    await page.goto('/inventory/movements');
    await expectHeading(page, 'حركات المخزون');
  });

  test('records a stock movement', async ({ page }) => {
    await login(page, USERS.admin);
    await page.goto('/inventory/movements');
    await expectHeading(page, 'حركات المخزون');

    const refId = `PO-E2E-${uniqueSuffix()}`;
    await page.getByRole('button', { name: 'تسجيل حركة' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('رقم المنتج').fill('SS-001');
    await dialog.getByLabel('رقم المستودع').fill('WH-001');
    await dialog.getByLabel('نوع الحركة').selectOption('in');
    await dialog.getByLabel('الكمية').fill('5');
    await dialog.getByLabel('نوع المرجع').fill('purchase_order');
    await dialog.getByLabel('رقم المرجع').fill(refId);
    await dialog.getByLabel('ملاحظات').fill('Movement created by Playwright E2E');
    await dialog.getByRole('button', { name: 'حفظ' }).click();

    await expect(page.getByText(refId).first()).toBeVisible({ timeout: 15_000 });
  });
});
