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

    const name = `E2E Product ${uniqueSuffix()}`;
    await page.getByRole('button', { name: 'إضافة صنف جديد' }).click();
    const dialog = page.getByRole('dialog');

    // SKU (الكود) is auto-generated from the next PRD-… code and is editable
    // (the field's own title says "يُنشأ تلقائياً، ويمكنك تعديله"). Assert it was
    // prefilled with the next code rather than filled by the test.
    const sku = dialog.getByLabel('الكود (SKU)');
    await expect(sku).toBeEnabled();
    await expect(sku).not.toHaveValue('');
    await expect(sku).toHaveValue(/^PRD-/);

    // الفئة and الوحدة are SelectField comboboxes: click the trigger, pick from the listbox.
    await dialog.getByLabel('الفئة').click();
    await page.getByRole('option').filter({ hasText: 'Raw Materials' }).click();

    await dialog.getByLabel('الاسم').fill(name);

    await dialog.getByLabel('الوحدة', { exact: true }).click();
    await page.getByRole('option', { name: 'قطعة', exact: true }).click();

    // السعر والتكلفة numeric fields — schema requires unitPrice >= 0.
    await dialog.getByLabel('سعر الوحدة').fill('45');
    await dialog.getByLabel('تكلفة الوحدة').fill('22');

    await dialog.getByRole('button', { name: 'حفظ' }).click();

    await expect(page.getByText('تم إضافة المنتج بنجاح.').first()).toBeVisible();

    await page.getByPlaceholder('بحث في المنتجات...').fill(name);
    await expect(page.getByText(name).first()).toBeVisible();
  });
});
