import { test } from '@playwright/test';
import { USERS, login, expectHeading } from './helpers';

test.describe('Module pages render', () => {
  test('procurement pages render', async ({ page }) => {
    await login(page, USERS.admin);
    await page.goto('/procurement/dashboard');
    await expectHeading(page, 'لوحة التحكم - المشتريات');
    await page.goto('/procurement/requisitions');
    await expectHeading(page, 'طلبات الشراء');
    await page.goto('/procurement/purchase-orders');
    await expectHeading(page, 'أوامر الشراء');
    await page.goto('/procurement/goods-receipts');
    await expectHeading(page, 'استلام البضائع');
  });

  test('production pages render', async ({ page }) => {
    await login(page, USERS.admin);
    await page.goto('/production/dashboard');
    await expectHeading(page, 'لوحة التحكم - الإنتاج');
    await page.goto('/production/boms');
    await expectHeading(page, 'قوائم المواد');
    await page.goto('/production/orders');
    await expectHeading(page, 'أوامر الإنتاج');
    await page.goto('/production/work-centers');
    await expectHeading(page, 'مراكز العمل');
    await page.goto('/production/routings');
    await expectHeading(page, 'مسارات الإنتاج');
  });

  test('sales pages render', async ({ page }) => {
    await login(page, USERS.admin);
    await page.goto('/sales/dashboard');
    await expectHeading(page, 'لوحة التحكم - المبيعات');
    await page.goto('/sales/quotations');
    await expectHeading(page, 'عروض الأسعار');
    await page.goto('/sales/orders');
    await expectHeading(page, 'أوامر البيع');
    await page.goto('/sales/deliveries');
    await expectHeading(page, 'التوصيلات');
  });

  test('admin settings pages render', async ({ page }) => {
    await login(page, USERS.admin);
    await page.goto('/settings/profile');
    await expectHeading(page, 'الملف الشخصي');
    await page.goto('/settings/password');
    await expectHeading(page, 'تغيير كلمة المرور');
  });
});
