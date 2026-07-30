import { test, expect } from '@playwright/test';

const USERS = {
  admin: { email: 'admin@factory.local', password: 'admin123!', displayName: 'Admin User' },
  owner: { email: 'owner@factory.local', password: 'owner123!', displayName: 'Factory Owner' },
  clerk: { email: 'inventory@factory.local', password: 'inv123!', displayName: 'Inventory Clerk' },
  officer: { email: 'procurement@factory.local', password: 'proc123!', displayName: 'Procurement Officer' },
};

async function login(page, user) {
  await page.goto('/auth/login');
  await page.waitForSelector('#email', { timeout: 5000 });
  await page.fill('#email', user.email);
  await page.fill('#password', user.password);
  await page.click('button:has-text("Sign In")');
  await page.waitForURL('**/dashboard', { timeout: 10000 });
  await expect(page.locator('h1')).toContainText('Dashboard');
}

test.describe.configure({ mode: 'serial' });

test.describe('ERP Simulation - Full Data Flow', () => {

  // --- 1. LOGIN ---
  test('1. Login and dashboard', async ({ page }) => {
    await login(page, USERS.admin);
    await expect(page.locator('text=Welcome back, Admin User')).toBeVisible();
    await expect(page.locator('text=Total Products')).toBeVisible();
  });

  // --- 2. MASTER DATA PAGES (verify seed data renders) ---
  test('2. Master data pages render with seed data', async ({ page }) => {
    await login(page, USERS.admin);

    // Categories
    await page.click('a:has-text("Categories")');
    await page.waitForSelector('h1:has-text("Categories")');

    // Products - verify seed products visible
    await page.click('a:has-text("Products")');
    await page.waitForSelector('h1:has-text("Products")');
    await expect(page.locator('text=Widget X100')).toBeVisible();

    // Suppliers
    await page.click('a:has-text("Suppliers")');
    await page.waitForSelector('h1:has-text("Suppliers")');
    await expect(page.locator('text=SteelCorp Ltd')).toBeVisible();

    // Customers
    await page.click('a:has-text("Customers")');
    await page.waitForSelector('h1:has-text("Customers")');
    await expect(page.locator('text=BuildIt Construction')).toBeVisible();

    // Warehouses
    await page.click('a:has-text("Warehouses")');
    await page.waitForSelector('h1:has-text("Warehouses")');
    await expect(page.locator('text=Main Warehouse')).toBeVisible();

    // Locations
    await page.click('a:has-text("Locations")');
    await page.waitForSelector('h1:has-text("Locations")');
    await expect(page.locator('text=Aisle A - Rack 1')).toBeVisible();
  });

  // --- 3. CATEGORY & PRODUCT CREATION ---
  test('3. Create category and product via form dialog', async ({ page }) => {
    await login(page, USERS.admin);

    // Create a category
    await page.click('a:has-text("Categories")');
    await page.waitForSelector('h1:has-text("Categories")');
    await page.click('button:has-text("Add Category")');
    await page.waitForTimeout(500);
    await page.fill('#name', 'E2E Cat');
    await page.fill('#description', 'E2E test category');
    await page.locator('button:has-text("Save")').click();
    await page.waitForTimeout(2000);

    // Create a product using seed category RAW
    await page.click('a:has-text("Products")');
    await page.waitForSelector('h1:has-text("Products")');
    await page.click('button:has-text("Add Product")');
    await page.waitForTimeout(500);

    // Code (SKU) label produces id="code-(sku)" - use attribute selector
    await page.fill('[id="code-(sku)"]', 'E2E-PROD-001');
    await page.fill('#name', 'E2E Test Product');
    await page.selectOption('#category', 'RAW');
    await page.fill('#unit', 'pcs');
    await page.locator('button:has-text("Save")').click();
    await page.waitForTimeout(2000);
  });

  // --- 4. PROCUREMENT PAGES ---
  test('4. Procurement pages render', async ({ page }) => {
    await login(page, USERS.admin);

    await page.click('button:has-text("Procurement")');

    await page.click('a:has-text("Requisitions")');
    await page.waitForSelector('h1:has-text("Purchase Requisitions")');

    await page.click('a:has-text("Purchase Orders")');
    await page.waitForSelector('h1:has-text("Purchase Orders")');

    await page.click('a:has-text("Goods Receipts")');
    await page.waitForSelector('h1:has-text("Goods Receipts")');
  });

  // --- 5. PRODUCTION PAGES ---
  test('5. Production pages render', async ({ page }) => {
    await login(page, USERS.admin);

    await page.click('button:has-text("Production")');

    await page.click('a:has-text("BOMs")');
    await page.waitForSelector('h1:has-text("Bill of Materials")');

    await page.click('a:has-text("Orders")');
    await page.waitForSelector('h1:has-text("Production Orders")');
  });

  // --- 6. INVENTORY ---
  test('6. Stock levels show seed data', async ({ page }) => {
    await login(page, USERS.admin);

    await page.click('button:has-text("Inventory")');
    await page.click('a:has-text("Stock Levels")');
    await page.waitForSelector('h1:has-text("Stock Levels")');

    await expect(page.locator('text=Steel Sheet A')).toBeVisible();
    await expect(page.locator('text=Widget X100')).toBeVisible();
  });

  test('7. Record stock movement', async ({ page }) => {
    await login(page, USERS.admin);

    await page.click('button:has-text("Inventory")');
    await page.click('a:has-text("Movements")');
    await page.waitForSelector('h1:has-text("Stock Movements")');

    await page.click('button:has-text("Record Movement")');
    await page.waitForTimeout(500);
    await page.fill('#product-id', 'SS-001');
    await page.fill('#warehouse-id', 'WH-001');
    await page.selectOption('#movement-type', 'IN');
    await page.fill('#quantity', '50');
    await page.fill('#reference-type', 'purchase_order');
    await page.fill('#reference-id', 'PO-E2E-001');
    await page.fill('#notes', 'E2E test movement');
    await page.locator('button:has-text("Save")').click();
    await page.waitForTimeout(2000);
  });

  // --- 7. SETTINGS ---
  test('8. Profile page renders and updates', async ({ page }) => {
    await page.goto('/auth/login');
    await page.waitForSelector('#email', { timeout: 5000 });
    await page.fill('#email', USERS.admin.email);
    await page.fill('#password', USERS.admin.password);
    await page.click('button:has-text("Sign In")');
    await page.waitForURL('**/dashboard', { timeout: 10000 });

    await page.click('button:has-text("Settings")');
    await page.click('a:has-text("Profile")');
    await page.waitForSelector('h1:has-text("Profile")');
    await expect(page.locator('text=Admin User')).toBeVisible();

    const nameInput = page.locator('#displayName');
    await nameInput.clear();
    await nameInput.fill('Admin User (Updated)');
    await page.locator('button:has-text("Save Changes")').click();
    await page.waitForTimeout(1500);
  });

  // --- 8. RBAC ---
  test('9. RBAC: procurement officer scoped correctly', async ({ page }) => {
    await page.goto('/auth/login');
    await page.waitForSelector('#email', { timeout: 5000 });
    await page.fill('#email', USERS.officer.email);
    await page.fill('#password', USERS.officer.password);
    await page.click('button:has-text("Sign In")');
    await page.waitForURL('**/dashboard', { timeout: 10000 });
    await expect(page.locator('text=Welcome back, Procurement Officer')).toBeVisible();

    await expect(page.locator('button:has-text("Procurement")')).toBeVisible();
    await expect(page.locator('a:has-text("Suppliers")')).toBeVisible();
    await expect(page.locator('a:has-text("Products")')).toBeVisible();
    await expect(page.locator('button:has-text("Inventory")')).not.toBeVisible();
    await expect(page.locator('button:has-text("Production")')).not.toBeVisible();
    await expect(page.locator('a:has-text("Customers")')).not.toBeVisible();
    await expect(page.locator('a:has-text("Warehouses")')).not.toBeVisible();
    await expect(page.locator('a:has-text("Locations")')).not.toBeVisible();
  });

  test('10. RBAC: inventory clerk scoped correctly', async ({ page }) => {
    await page.goto('/auth/login');
    await page.waitForSelector('#email', { timeout: 5000 });
    await page.fill('#email', USERS.clerk.email);
    await page.fill('#password', USERS.clerk.password);
    await page.click('button:has-text("Sign In")');
    await page.waitForURL('**/dashboard', { timeout: 10000 });
    await expect(page.locator('text=Welcome back, Inventory Clerk')).toBeVisible();

    await expect(page.locator('button:has-text("Inventory")')).toBeVisible();
    await expect(page.locator('a:has-text("Products")')).toBeVisible();
    await expect(page.locator('a:has-text("Warehouses")')).toBeVisible();
    await expect(page.locator('a:has-text("Locations")')).toBeVisible();
    await expect(page.locator('button:has-text("Procurement")')).not.toBeVisible();
    await expect(page.locator('button:has-text("Production")')).not.toBeVisible();
    await expect(page.locator('a:has-text("Suppliers")')).not.toBeVisible();
    await expect(page.locator('a:has-text("Customers")')).not.toBeVisible();
  });

  // --- 9. FORGOT PASSWORD ---
  test('11. Forgot password modal', async ({ page }) => {
    await page.goto('/auth/login');
    await page.waitForSelector('#email', { timeout: 5000 });

    await page.click('text=Forgot password?');
    await page.waitForSelector('#reset-email');
    await expect(page.locator('text=Reset Password')).toBeVisible();

    await page.click('button:has-text("Cancel")');
    await page.waitForTimeout(500);
  });
});
