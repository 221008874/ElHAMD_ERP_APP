# First Admin Setup Guide

Set up the first admin user for the Factory ERP pilot deployment.

---

## Prerequisites

- Node.js 18+ installed
- Firebase project created: `elhamd-erp-b755a`
- Firebase project has **Authentication** and **Firestore** enabled
- Service account key downloaded from Firebase Console
- App deployed to Vercel (or running locally with `npm run dev`)

---

## Step 1: Create Firebase User

1. Go to [Firebase Console](https://console.firebase.google.com/project/elhamd-erp-b755a/overview)
2. Navigate: **Authentication** → **Users** → **Add user**
3. Enter:
   - **Email:** `admin@yourcompany.com` (use your real email)
   - **Password:** Choose a strong password
4. Click **Add user**

---

## Step 2: Download Service Account Key

1. Navigate: **Project settings** → **Service accounts**
2. Click **Generate new private key**
3. Save the downloaded JSON file as `service-account.json` in the project root
4. **Never commit this file to git** — it's already in `.gitignore`

---

## Step 3: Run Bootstrap Script

From the project root, run:

```bash
npx tsx scripts/bootstrap-admin.ts admin@yourcompany.com --service-account ./service-account.json
```

Replace `admin@yourcompany.com` with the email you used in Step 1.

**Expected output:**

```
🔐  Admin Bootstrap Script

Target user: admin@yourcompany.com

📋  Step 1/3: Validating user exists in Firebase Auth...
  ✅  User found: abc123xxx (admin@yourcompany.com)

📋  Step 2/3: Creating admin role document in Firestore...
  ✅  Role 'admin' created successfully.

📋  Step 3/3: Assigning admin custom claim...
  ✅  Custom claim 'roleId: admin' assigned to admin@yourcompany.com

📋  Verifying claim was applied...
  ✅  Verified: roleId = admin

🎉  Bootstrap complete! User admin@yourcompany.com is now an admin.
```

**If the script has already been run before:**

```
📋  Step 2/3: Creating admin role document in Firestore...
  ℹ️   Role 'admin' already exists — skipping creation (idempotent).

📋  Step 3/3: Assigning admin custom claim...
  ℹ️   User already has roleId=admin — skipping assignment (idempotent).
```

---

## Step 4: Login

1. Open your deployed app URL (e.g. `https://your-app.vercel.app`)
2. Enter the email and password from Step 1
3. Click **Sign In**
4. You should see the full dashboard with all navigation menu items (Dashboard, Inventory, Procurement, Production, Sales, Reports, Settings)

**What you should see as admin:**
- All sidebar menu items visible
- Create/Edit/Delete buttons on all entity pages
- Access to Audit Logs
- Access to Settings

---

## Step 5: Verify Permissions

1. Navigate to **Dashboard** — should show summary cards
2. Navigate to **Inventory** → **Products** — should see product list (empty is fine)
3. Click **Add Product** — form should open
4. Navigate to **Settings** → **Roles** — should see role management
5. Check **Audit Logs** — the bootstrap action may be logged (if seed data was added)

---

## Step 6: Create Additional Roles

Before creating users, seed the standard roles:

### Option A: Using Firebase Console (manual)

For each role, create a document in the `roles` collection:

| Document ID | Data |
|-------------|------|
| `manager` | `{ "name": "Manager", "permissions": ["users:read", "roles:read", "products:read", "products:write", ...], "isSystem": true }` |
| `viewer` | `{ "name": "Viewer", "permissions": ["users:read", "roles:read", "products:read", ...], "isSystem": true }` |
| `inventory-clerk` | `{ "name": "Inventory Clerk", "permissions": ["products:read", "warehouses:read", "inventory:read", "inventory:write", ...], "isSystem": true }` |
| `procurement-officer` | `{ "name": "Procurement Officer", "permissions": ["products:read", "suppliers:read", "procurement:read", ...], "isSystem": true }` |
| `production-supervisor` | `{ "name": "Production Supervisor", "permissions": ["products:read", "production:read", "production:write", ...], "isSystem": true }` |
| `sales-rep` | `{ "name": "Sales Rep", "permissions": ["products:read", "customers:read", "sales:read", ...], "isSystem": true }` |

Full permission arrays for each role are in `firestore-seed/role-seed.json`.

### Option B: Using firestore-seed (CLI)

1. Install `firebase-tools` or use `npx`
2. Use `npx firestore-seed` or manually add each document via the Firebase Console

---

## Step 7: Create Initial Users

1. Go to **Firebase Console** → **Authentication** → **Users**
2. Click **Add user** for each person:
   - Procurement Officer
   - Inventory Clerk
   - Production Supervisor
   - Sales Rep
3. Run the bootstrap script for each to assign their role:

```bash
npx tsx scripts/assign-role.ts procurement-officer@company.com procurement-officer --service-account ./service-account.json
```

> **Note:** A `scripts/assign-role.ts` helper script may be created later. For now, set custom claims manually via Firebase Console:
> 1. Go to **Authentication** → **Users**
> 2. Click on the user → **Add custom claim**
> 3. Enter: `{ "roleId": "procurement-officer" }`
> 4. Also create the corresponding role document in Firestore `roles/procurement-officer`

---

## Step 8: Create Initial Master Data

After logging in as admin:

1. **Warehouses** → Add at least one warehouse (e.g., "Main Warehouse")
2. **Locations** → Add locations within the warehouse (e.g., "Aisle A", "Aisle B")
3. **Categories** → Add product categories (e.g., "Raw Materials", "Finished Goods")
4. **Products** → Add a few products
5. **Suppliers** → Add at least one supplier
6. **Customers** → Add at least one customer

---

## Step 9: Apply Seed Data (Optional)

If you want to pre-load sample data for testing:

1. Open `firestore-seed/role-seed.json`
2. Copy each role's data into the Firebase Console Firestore `roles` collection
3. Set document IDs to match the custom claims you'll assign (e.g., `manager`, `viewer`, etc.)

---

## Step 10: Verify Audit Logs

1. Perform a test action (e.g., create a product)
2. Navigate to **Audit Logs** from the sidebar
3. Verify the action appears in the log with correct userId, action, resource, and timestamp

---

## Environment Configuration Summary

### Vercel Environment Variables

Set these in Vercel dashboard → Project → Settings → Environment Variables:

| Variable | Value |
|----------|-------|
| `VITE_FIREBASE_API_KEY` | (your project web API key — from Firebase Console → Project settings → General; don't commit the live value) |
| `VITE_FIREBASE_AUTH_DOMAIN` | `elhamd-erp-b755a.firebaseapp.com` |
| `VITE_FIREBASE_PROJECT_ID` | `elhamd-erp-b755a` |
| `VITE_FIREBASE_STORAGE_BUCKET` | `elhamd-erp-b755a.firebasestorage.app` |
| `VITE_FIREBASE_MESSAGING_SENDER_ID` | `271771935999` |
| `VITE_FIREBASE_APP_ID` | `1:271771935999:web:adc30ebaa1620077e518ca` |
| `VITE_USE_EMULATORS` | `false` |
| `FIREBASE_SERVICE_ACCOUNT` | (JSON string of service account key — for document API functions) |

### Service Account for Bootstrap Script

The script supports three credential sources:
1. `--service-account <path>` flag
2. `FIREBASE_SERVICE_ACCOUNT` env var (JSON string)
3. `GOOGLE_APPLICATION_CREDENTIALS` env var (path)
