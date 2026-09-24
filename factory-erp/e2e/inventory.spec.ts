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

    // المنتج / المستودع / نوع الحركة / نوع المرجع are SelectField comboboxes.
    await dialog.getByLabel('المنتج', { exact: true }).click();
    await page.getByRole('option', { name: 'Steel Sheet A' }).click();

    // المستودع is prefilled from General Settings' default warehouse —
    // verify that live, and only pick manually if no default is configured.
    const whTrigger = dialog.getByLabel('المستودع', { exact: true });
    const triggerText = await whTrigger.innerText();
    if (!triggerText.includes('Main Warehouse')) {
      await whTrigger.click();
      await page.getByRole('option', { name: 'Main Warehouse' }).click();
    }

    await dialog.getByLabel('نوع الحركة', { exact: true }).click();
    // 'وارد' also prefixes 'تحويل وارد' — match the exact option name.
    await page.getByRole('option', { name: 'وارد', exact: true }).click();

    await dialog.getByLabel('الكمية').fill('5');

    await dialog.getByLabel('نوع المرجع', { exact: true }).click();
    await page.getByRole('option', { name: 'أمر شراء', exact: true }).click();

    await dialog.getByLabel('رقم المرجع').fill(refId);
    await dialog.getByLabel('ملاحظات').fill('Movement created by Playwright E2E');
    await dialog.getByRole('button', { name: 'حفظ' }).click();

    await expect(page.getByText(refId).first()).toBeVisible({ timeout: 15_000 });
  });
});
