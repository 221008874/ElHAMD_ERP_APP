# Pilot Deployment Verification Checklist

**Date:** 2026-06-23
**Project:** Factory ERP — `elhamd-erp-b755a`

---

## 1. Firebase

### 1.1 Firestore Rules

- [ ] ✅ **Rules deployed** — `firestore.rules` uploaded to `elhamd-erp-b755a`
- [ ] ✅ **Rules compile without errors** — verified during deploy (4 warnings are unused functions only)
- [ ] ✅ **Rules enforce RBAC** — all collections gated by `hasPerm()` checks
- [ ] ✅ **Audit logs are append-only** — `allow create: if hasPerm('audit:read')`, update/delete denied

### 1.2 Firestore Indexes

- [ ] ✅ **Indexes deployed** — all composite indexes created successfully
- [ ] ✅ **Single-field index removed** — `audit_logs/timestamp DESC` deleted (now automatic)

### 1.3 Firebase Authentication

- [ ] ✅ **Auth enabled** — at least one sign-in provider configured (Email/Password recommended)
- [ ] ✅ **Admin user created** — user exists in Firebase Auth
- [ ] ✅ **Custom claim applied** — user has `roleId: "admin"` custom claim

### 1.4 Firestore Collections

- [ ] **`roles/admin` document exists** with:
  ```json
  {
    "name": "Administrator",
    "permissions": ["*"],
    "description": "Full system access",
    "isSystem": true
  }
  ```
- [ ] **Other role documents exist** (manager, viewer, inventory-clerk, procurement-officer, production-supervisor, sales-rep)
- [ ] **Empty roles collection returns `ROLE_NOT_FOUND` error** on login (expected for non-admin users)

---

## 2. Application

### 2.1 Build & Deployment

- [ ] ✅ **`npm run build` passes** — 0 errors
- [ ] ✅ **`npx tsc --noEmit` passes** — 0 errors
- [ ] ✅ **`npm test` passes** — 68/68 tests
- [ ] **Vercel build passes** — `api/` serverless functions compile with `api/tsconfig.json`
- [ ] **Vercel env vars configured** — all 6 `VITE_FIREBASE_*` variables added in Vercel dashboard

### 2.2 Authentication

- [ ] **Login page loads** at app URL
- [ ] **Login succeeds** with admin user credentials
- [ ] **Login fails gracefully** with invalid credentials
- [ ] **Register page loads** (if enabled)
- [ ] **Logout works** — redirects to login page

### 2.3 Authorization

- [ ] **Admin sees all menu items** (dashboard, inventory, procurement, production, sales, reports, settings)
- [ ] **Viewer sees read-only data** — no create/edit/delete buttons visible
- [ ] **Unauthenticated access redirects** to login page
- [ ] **Permission error shows friendly message** (not a crash)
- [ ] **Role change takes effect** — clear cache and re-login

### 2.4 Audit Logging

- [ ] **Significant operations logged** — create, update, status transitions
- [ ] **Audit log contains**: userId, action, resource, resourceId, timestamp, details
- [ ] **Audit page accessible** by users with `audit:read` permission

---

## 3. Business Flows

### 3.1 Procurement

- [ ] **Create Purchase Requisition** — status `draft`
- [ ] **Submit Requisition** — status `submitted`
- [ ] **Approve Requisition** — status `approved` (requires different user with `procurement:approve`)
- [ ] **Create Purchase Order** — status `draft`
- [ ] **Approve Purchase Order** — status `approved`
- [ ] **Send Purchase Order** — status `sent`
- [ ] **Create Goods Receipt** — references PO, status `draft`
- [ ] **Post Goods Receipt** — status `posted`, stock levels updated
- [ ] **Verify stock levels updated** — inventory reflects received quantities
- [ ] **Requisition self-approval prevented** — error when requester tries to approve their own

### 3.2 Inventory

- [ ] **View stock levels** — for a product across warehouses
- [ ] **Create stock adjustment** — positive or negative quantity change
- [ ] **Verify movement recorded** — `stock_movements` collection has entry
- [ ] **Create stock transfer** — from source to destination warehouse/location
- [ ] **Approve stock transfer** — requires different user with `inventory:write`
- [ ] **Complete stock transfer** — quantities updated in both warehouses
- [ ] **Transfer self-approval prevented** — error when creator tries to approve their own

### 3.3 Production

- [ ] **Create BOM** — list materials/quantities for a product, status `draft`
- [ ] **Activate BOM** — status `active`
- [ ] **Create Production Order** — references BOM, status `pending`
- [ ] **Approve Production Order** — status `approved` (requires different user with `production:approve`)
- [ ] **Start Production** — status `processing`
- [ ] **Complete Production** — status `completed`, finished good added to inventory
- [ ] **Production self-approval prevented** — error when creator tries to approve their own

### 3.4 Sales

- [ ] **Create Quotation** — for a customer, status `draft`
- [ ] **Create Sales Order** — from quotation or direct, status `draft`
- [ ] **Create Delivery** — references sales order, status `pending`
- [ ] **Complete Delivery** — status `completed`, inventory decremented
- [ ] **Verify stock adjustments** — delivered quantities removed from stock

---

## 4. Edge Cases

- [ ] **Concurrent access** — two users operating on same data
- [ ] **Network interruption** — error handling on failed Firestore operations
- [ ] **Empty states** — lists show meaningful message when no data
- [ ] **Invalid data** — form validation prevents bad data entry
- [ ] **Long names** — input fields handle long text without breaking UI
- [ ] **Rapid clicks** — double-submit prevention on critical actions

---

## 5. API Serverless Functions (Documents)

- [ ] **`GITHUB_TOKEN` configured** in Vercel environment
- [ ] **`GITHUB_OWNER` configured**
- [ ] **`GITHUB_REPO` configured**
- [ ] **Document upload works** — file stored in GitHub repo
- [ ] **Document download works** — file retrieved and served
- [ ] **Document delete works** — file removed from GitHub repo
- [ ] **Unauthenticated request rejected** — missing/expired token returns 401

---

## Sign-off

| Area | Verified By | Date | Status |
|------|-------------|------|--------|
| Firebase Setup | | | ⬜ |
| Authentication | | | ⬜ |
| Authorization | | | ⬜ |
| Procurement Flow | | | ⬜ |
| Inventory Flow | | | ⬜ |
| Production Flow | | | ⬜ |
| Sales Flow | | | ⬜ |
| Audit Logging | | | ⬜ |
| Documents API | | | ⬜ |
