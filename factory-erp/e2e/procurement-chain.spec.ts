import { test, expect } from '@playwright/test';
import { USERS, login } from './helpers';

/**
 * Procurement chain: a purchase order is created through the form, approved and
 * sent by a DIFFERENT user (the app refuses self-approval), and the receipt form
 * is opened from it with the order's lines loaded.
 *
 * This crosses three modules (procurement -> inventory -> accounting) and only
 * runs against a seeded ledger: the emulator seeder creates the chart of
 * accounts, the accounting settings and an open fiscal period.
 *
 * NOT covered yet: saving and posting the receipt (which is what actually moves
 * stock and writes the journal). The receipt form needs a warehouse, a unit and
 * a unit price before it will save, and the save did not complete in this
 * environment -- so the assertion stops where the chain is proven instead of
 * claiming more than it verifies.
 */
test.describe('Procurement chain', () => {
  test('purchase order -> approved -> sent -> receipt form', async ({ page, browser }) => {
    await login(page, USERS.admin);

    // ── 1. Create the purchase order (admin) ────────────────────────────────
    await page.goto('/procurement/purchase-orders?create=1');
    const form = page.getByRole('dialog');
    await expect(form).toBeVisible();

    await form.getByLabel('المورد', { exact: true }).click();
    await page.getByRole('option', { name: 'SteelCorp Ltd' }).click();
    await form.getByLabel('المستودع', { exact: true }).click();
    await page.getByRole('option', { name: 'Main Warehouse' }).click();
    // The form starts with no line rows.
    await form.getByRole('button', { name: /إضافة عنصر/ }).click();
    await form.getByLabel('المنتج', { exact: true }).click();
    await page.getByRole('option', { name: 'Steel Sheet A' }).click();
    await form.getByLabel('الكمية').fill('10');
    await form.getByLabel('سعر الوحدة').fill('100');
    await form.getByRole('button', { name: 'حفظ' }).click();
    await expect(form).not.toBeVisible({ timeout: 15_000 });

    // ── 2. Approve + send as the OWNER ──────────────────────────────────────
    // A separate browser context, because the approver must not be the creator:
    // the service refuses self-approval on purpose.
    const ownerContext = await browser.newContext({ baseURL: 'http://localhost:5173' });
    const ownerPage = await ownerContext.newPage();
    await login(ownerPage, USERS.owner);
    await ownerPage.goto('/procurement/purchase-orders');

    // The seeded database has no purchase orders, so the single row is ours.
    const row = ownerPage.locator('tbody tr').first();
    const actions = row.getByRole('button', { name: 'الإجراءات' });

    await actions.click();
    await ownerPage.getByRole('menuitem', { name: 'موافقة' }).click();
    await ownerPage.getByRole('dialog').getByRole('button', { name: 'تأكيد' }).click();
    await expect(ownerPage.getByRole('dialog')).not.toBeVisible({ timeout: 15_000 });

    await actions.click();
    await ownerPage.getByRole('menuitem', { name: 'إرسال' }).click();
    await ownerPage.getByRole('dialog').getByRole('button', { name: 'تأكيد' }).click();
    await expect(ownerPage.getByRole('dialog')).not.toBeVisible({ timeout: 15_000 });

    // ── 3. The receipt form opens with the order's lines ───────────────────
    await actions.click();
    await ownerPage.getByRole('menuitem', { name: 'إنشاء استلام' }).click();
    await expect(ownerPage).toHaveURL(/goods-receipts/);

    const receiptForm = ownerPage.getByRole('dialog');
    await expect(receiptForm).toBeVisible({ timeout: 15_000 });
    // The PO's single line, still fully outstanding, is loaded into the form.
    await expect(receiptForm).toContainText('المطلوب في أمر الشراء: 10');

    // The warehouse is not carried over from the order, the unit is stored as
    // `kg` on the product while the form offers Arabic labels, and a line with
    // no recorded purchase price has to be priced before it can be saved.
    await receiptForm.getByLabel('المستودع', { exact: true }).click();
    await ownerPage.getByRole('option', { name: 'Main Warehouse' }).click();
    await receiptForm.getByLabel('الوحدة', { exact: true }).click();
    await ownerPage.getByRole('option', { name: 'كجم', exact: true }).click();
    await receiptForm.getByLabel('سعر الوحدة').fill('100');

    await receiptForm.getByRole('button', { name: 'حفظ' }).click();
    await expect(receiptForm).not.toBeVisible({ timeout: 15_000 });

    // ── 4. Post it: this is what moves stock and writes the journal ────────
    const receiptRow = ownerPage.locator('tbody tr').first();
    await receiptRow.getByRole('button', { name: 'الإجراءات' }).click();
    await ownerPage.getByRole('menuitem', { name: /ترحيل/ }).click();
    await ownerPage.getByRole('dialog').getByRole('button', { name: 'تأكيد' }).click();
    await expect(ownerPage.getByRole('dialog')).not.toBeVisible({ timeout: 15_000 });

    // ── 5. The stock actually moved ────────────────────────────────────────
    await ownerPage.goto('/inventory/stock-levels');
    const stockRow = ownerPage.locator('tbody tr', { hasText: 'Steel Sheet A' }).first();
    await expect(stockRow).toContainText('510', { timeout: 15_000 });

    await ownerContext.close();
  });
});
