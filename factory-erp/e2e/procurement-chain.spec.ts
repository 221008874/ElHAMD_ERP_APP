import { test, expect, type Page } from '@playwright/test';
import { USERS, login } from './helpers';

/**
 * Procurement chain: a purchase order is created through the form, approved and
 * sent by a DIFFERENT user (the app refuses self-approval), received, posted --
 * which moves stock and writes a journal entry -- and the stock delta is
 * asserted.
 *
 * It crosses three modules (procurement -> inventory -> accounting) and only
 * runs against a seeded ledger: the emulator seeder creates the chart of
 * accounts, the accounting settings and an open fiscal period.
 */
test.describe('Procurement chain', () => {
  /** Quantity of Steel Sheet A, read from the first numeric cell of its row. */
  async function quantityOf(page: Page): Promise<number> {
    const row = page.locator('tbody tr', { hasText: 'Steel Sheet A' }).first();
    const cells = (await row.locator('td').allInnerTexts()).map((t) => t.trim());
    // The first purely numeric cell is الكمية (product and warehouse are text).
    return Number(cells.find((t) => /^\d+(\.\d+)?$/.test(t)));
  }

  test('purchase order -> goods receipt posts stock', async ({ page, browser }) => {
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

    // ── 2. Owner session: the approver must not be the creator ─────────────
    const ownerContext = await browser.newContext({ baseURL: 'http://localhost:5173' });
    const ownerPage = await ownerContext.newPage();
    await login(ownerPage, USERS.owner);

    // Baseline BEFORE receiving: the other specs share this database and also
    // move stock, so the assertion is a delta, never an absolute figure.
    await ownerPage.goto('/inventory/stock-levels');
    const before = await quantityOf(ownerPage);

    // ── 3. Approve + send ──────────────────────────────────────────────────
    await ownerPage.goto('/procurement/purchase-orders');
    // No purchase orders are seeded, so the single row is the one just created.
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

    // ── 4. Receive the goods ───────────────────────────────────────────────
    await actions.click();
    await ownerPage.getByRole('menuitem', { name: 'إنشاء استلام' }).click();
    await expect(ownerPage).toHaveURL(/goods-receipts/);

    const receiptForm = ownerPage.getByRole('dialog');
    await expect(receiptForm).toBeVisible({ timeout: 15_000 });
    await expect(receiptForm).toContainText('المطلوب في أمر الشراء: 10');

    // The warehouse is not carried over from the order; the product code/name,
    // the unit and the ordered price are prefilled from the PO line.
    await receiptForm.getByLabel('المستودع', { exact: true }).click();
    await ownerPage.getByRole('option', { name: 'Main Warehouse' }).click();

    await receiptForm.getByRole('button', { name: 'حفظ' }).click();
    await expect(receiptForm).not.toBeVisible({ timeout: 15_000 });

    // ── 5. Post it: this is what moves stock and writes the journal ────────
    const receiptRow = ownerPage.locator('tbody tr').first();
    await receiptRow.getByRole('button', { name: 'الإجراءات' }).click();
    await ownerPage.getByRole('menuitem', { name: /ترحيل/ }).click();
    await ownerPage.getByRole('dialog').getByRole('button', { name: 'تأكيد' }).click();
    await expect(ownerPage.getByRole('dialog')).not.toBeVisible({ timeout: 15_000 });

    // ── 6. The stock actually moved by exactly the received quantity ───────
    await ownerPage.goto('/inventory/stock-levels');
    await expect.poll(() => quantityOf(ownerPage), { timeout: 15_000 }).toBe(before + 10);

    await ownerContext.close();
  });
});
