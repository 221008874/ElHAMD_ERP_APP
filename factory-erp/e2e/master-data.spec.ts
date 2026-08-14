import { test, expect } from '@playwright/test';
import { USERS, login, expectHeading, uniqueSuffix } from './helpers';

test.describe('Master data', () => {
  test('categories page renders seed data', async ({ page }) => {
    await login(page, USERS.admin);
    await page.goto('/master-data/categories');
    await expectHeading(page, 'الفئات');
    await expect(page.getByText('Raw Materials').first()).toBeVisible();
  });

  test('products page renders seed data', async ({ page }) => {
    await login(page, USERS.admin);
    await page.goto('/master-data/products');
    await expectHeading(page, 'المنتجات');
    await expect(page.getByText('Widget X100').first()).toBeVisible();
    await expect(page.getByText('Steel Sheet A').first()).toBeVisible();
  });

  test('suppliers page renders seed data', async ({ page }) => {
    await login(page, USERS.admin);
    await page.goto('/master-data/suppliers');
    await expectHeading(page, 'الموردون');
    await expect(page.getByText('SteelCorp Ltd').first()).toBeVisible();
  });

  test('customers page renders seed data', async ({ page }) => {
    await login(page, USERS.admin);
    await page.goto('/master-data/customers');
    await expectHeading(page, 'العملاء');
    await expect(page.getByText('BuildIt Construction').first()).toBeVisible();
  });

  test('warehouses page renders seed data', async ({ page }) => {
    await login(page, USERS.admin);
    await page.goto('/master-data/warehouses');
    await expectHeading(page, 'المستودعات');
    await expect(page.getByText('Main Warehouse').first()).toBeVisible();
  });

  test('locations page renders seed data', async ({ page }) => {
    await login(page, USERS.admin);
    await page.goto('/master-data/locations');
    await expectHeading(page, 'الأماكن');
    await expect(page.getByText('Aisle A - Rack 1').first()).toBeVisible();
  });

  test('creates a category via the form dialog', async ({ page }) => {
    await login(page, USERS.admin);
    await page.goto('/master-data/categories');
    await expectHeading(page, 'الفئات');

    const name = `E2E Cat ${uniqueSuffix()}`;
    await page.getByRole('button', { name: 'إضافة فئة' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('الاسم').fill(name);
    await dialog.getByLabel('الوصف').fill('Category created by Playwright E2E');
    await dialog.getByRole('button', { name: 'حفظ' }).click();

    await page.getByPlaceholder('بحث في الفئات...').fill(name);
    await expect(page.getByText(name).first()).toBeVisible();
  });

  test('creates a product end to end', async ({ page }) => {
    await login(page, USERS.admin);
    await page.goto('/master-data/products');
    await expectHeading(page, 'المنتجات');

    const code = `E2E-${uniqueSuffix()}`;
    await page.getByRole('button', { name: 'إضافة منتج' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('الكود (SKU)').fill(code);
    await dialog.getByLabel('الفئة').selectOption('RAW');
    await dialog.getByLabel('الاسم').fill(`E2E Product ${code}`);
    await dialog.getByLabel('الوحدة').fill('pcs');
    await dialog.getByRole('button', { name: 'حفظ' }).click();

    await expect(page.getByText('تم إضافة المنتج بنجاح.').first()).toBeVisible();

    await page.getByPlaceholder('بحث في المنتجات...').fill(code);
    await expect(page.getByText(code).first()).toBeVisible();
  });
});
