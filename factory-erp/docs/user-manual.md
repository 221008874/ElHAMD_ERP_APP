# ELHAMD ERP — User Manual

A complete operation guide for the factory ERP system, written from the actual codebase
(frontend + backend). It describes what each screen does, the permissions that gate it, and the
business rules enforced by the backend services and Firestore security rules.

> Interface language: Arabic (RTL). English labels in this manual refer to the corresponding
> Arabic UI strings as shown in the application.

---

## 1. System Overview

| Aspect | Detail |
|---|---|
| Frontend | React 19 + TypeScript + Vite, Arabic-first RTL UI, Zustand (client state), TanStack React Query (server state), TanStack Table, Tailwind CSS v4, react-router v7 |
| Backend | Firebase Authentication + Cloud Firestore (serverless). Serverless Vercel functions under `api/` for privileged operations. |
| Modules | Master data, Inventory, Procurement, Production, Quality, Assets & Maintenance, Sales, Reports, Documents, Admin (users/roles/audit), Settings |
| Firestore | 44 collections; all reads/writes governed by `firestore.rules` |
| Frontend services | ~34 service classes under `src/services/`; each maps 1:1 to a Firestore collection |

---

## 2. Getting Started

### 2.1 First login

1. Open the app. You land on `/auth/login`.
2. Enter your **email** and **password**, click **تسجيل الدخول** (Sign in).
3. If you forgot your password, click **نسيت كلمة المرور؟** — a reset email is sent to your inbox.
4. After login you are routed to `/dashboard`. If your account has no role, you are signed in but
   see no module access until an admin assigns you a role.

### 2.2 Signing out

Currently there is **no visible sign-out button in the UI** — the app shell (sidebar header,
top bar) shows the theme toggle and notification bell only. The auth store exposes `logout()`
(`src/stores/authStore.ts`) and clears the Firebase session + locally cached user/role when
called; a UI control can be added to the shell or profile page. Sessions also end when the
Firebase token expires.

### 2.3 First-time setup (owner/admin only)

The first administrator is bootstrapped from the command line (not the UI):

```bash
npx tsx scripts/bootstrap-owner.ts \
  --name "Admin Name" --email admin@company.com --password "secret123" \
  --service-account ./service-account.json
```

- Requires a Firebase **service-account JSON** (path via `--service-account` or env
  `GOOGLE_APPLICATION_CREDENTIALS`).
- `--force` allows re-running (otherwise the script refuses when an owner already exists).
- The owner is a single special user whose `roleId === 'owner'`. The owner **bypasses every
  permission check** in the UI and the security rules — keep these credentials safe.

---

## 3. Roles & Permissions

### 3.1 How permissions work

- Every user has a `roleId` pointing to a role document in the `roles` collection.
- A role is a list of **permissions** plus `name`, `description`, `isSystem`.
- The UI hides any navigation item / action the current user lacks permission for
  (`Sidebar.tsx`, `ProtectedRoute.tsx`, `QuickCreateFab.tsx`, `ReportsPage.tsx`).
- The backend re-checks the same permissions — UI hiding is convenience, rules/API are the
  enforcement.
- `owner` role: all checks short-circuit to "allowed".

### 3.2 Full permission list (as defined in `roles.ts`)

| Domain | Read | Write | Delete / Approve |
|---|---|---|---|
| Users | `users:read` | `users:write` | `users:delete` |
| Roles | `roles:read` | `roles:write` | — |
| Products | `products:read` | `products:write` | `products:delete` |
| Categories | `categories:read` | `categories:write` | — |
| Suppliers | `suppliers:read` | `suppliers:write` | `suppliers:delete` |
| Customers | `customers:read` | `customers:write` | `customers:delete` |
| Warehouses | `warehouses:read` | `warehouses:write` | — |
| Locations | `locations:read` | `locations:write` | — |
| Inventory | `inventory:read` | `inventory:write` | `inventory:transfer` |
| Procurement | `procurement:read` | `procurement:write` | `procurement:approve` |
| Production | `production:read` | `production:write` | `production:approve` |
| Quality | `quality:read` | `quality:write` | — |
| Assets | `assets:read` | `assets:write` | — |
| Sales | `sales:read` | `sales:write` | `sales:approve` |
| Reports | `reports:read` | — | `reports:export` |
| Audit | `audit:read` | — | — |
| Settings | `settings:read` | `settings:write` | — |
| Documents | `documents:read` | `documents:write` | — |

### 3.3 Seeded roles (`firestore-seed/role-seed.json`)

The seed script (see `docs/ROLE-SEEDING.md`) creates:

- **admin-role** — all permissions.
- **manager-role** — read + write across domains, no delete/approve of people functions.
- **inventory-clerk-role**, **procurement-officer-role**, **production-supervisor-role**,
  **sales-rep-role**, **viewer-role** — domain-scoped access.

### 3.4 Managing roles (Admin)

Screen: `/roles` (requires `roles:read`).

- View all roles; system roles (`isSystem`) are marked and protected from deletion.
- Create / edit a custom role with the **إضافة دور / تعديل الدور** form: name, description, and a
  checkbox list of permissions.
- Delete a custom role with confirmation. Assigning roles to users is done from the Users screen.

---

## 4. App Shell & Common UI

### 4.1 Sidebar navigation (`Sidebar.tsx`)

Items shown only if you have their read permission:

- لوحة التحكم (Dashboard) — always
- المستخدمون (Users) — `users:read`
- سجل التدقيق (Audit Logs) — `audit:read`
- الأدوار (Roles) — `roles:read`
- الفئات / المنتجات / الموردون / العملاء / المستودعات / الأماكن (master data)
- المستندات (Documents) — `documents:read`
- Collapsible groups: **المخزون**, **المشتريات**, **الإنتاج**, **المبيعات**, **الجودة**,
  **الأصول والصيانة** (each expands to its dashboard + sub-pages)
- التقارير (Reports) — `reports:read`
- الإعدادات (Settings): الملف الشخصي، تغيير كلمة المرور، الإشعارات

Your name + email are shown at the bottom of the sidebar. The theme toggle is in the sidebar header.

Top bar (desktop) / mobile header: notification **bell** with an unread-count badge (updates every
30s) — clicking it opens a dropdown of your 10 most recent notifications with **تحديد الكل
كمقروء** (mark all read); clicking a notification marks it read and navigates to its link;
**عرض الكل** opens the full notifications page. The theme toggle sits beside the bell.

### 4.2 Dashboard

Screen: `/dashboard` (any authenticated user).

- Welcome header (**مرحباً بعودتك، {name}**).
- 12 KPI cards (from `useFactoryKpis`): total products, inventory items, low stock, negative
  stock, production in-progress/pending, open requisitions, open NCRs, overdue CAPAs, overdue
  work orders, availability %, MRP planned items. Alert cards (low stock, negative stock, open
  NCRs, overdue CAPAs/work orders) get a red border tint.
- **الوحدات** section: module cards (المخزون، المشتريات، الإنتاج، الجودة، الأصول والصيانة،
  المبيعات) — each permission-gated and navigates to its module dashboard.
- Footer: last-KPI-generation timestamp.

### 4.3 Quick-create FAB (bottom-right floating button)

Opens a menu (title **إنشاء سريع**) — each action jumps to the corresponding create form and is
permission-gated:

| Action | Goes to | Requires |
|---|---|---|
| منتج جديد | `/master-data/products` | `products:write` |
| تحويل مخزون جديد | `/inventory/transfers` | `inventory:write` (nav); creating a transfer needs `inventory:transfer` |
| أمر شراء جديد | `/procurement/purchase-orders` | `procurement:write` |
| أمر إنتاج جديد | `/production/orders` | `production:write` |
| عرض سعر جديد | `/sales/quotations` | `sales:write` |

If you have none of these permissions, the FAB is hidden.

### 4.4 Common data-table experience

All list screens share `DataTable.tsx` + `TableToolbar.tsx`:

- **Search box** filters the current data.
- **Column sorting** (click a header).
- **Pagination** (صفحة X من Y, first/prev/next/last, rows-per-page).
- **Actions menu** per row (تعديل / حذف / approve / …) — each gated by permission.
- Create/edit happen in a **dialog** (`FormDialog.tsx`) with validation messages in Arabic
  (`validation.*` keys, e.g. "الاسم مطلوب", "الكمية يجب أن تكون أكبر من صفر").
- Deletes require a **confirm dialog** (`ConfirmDialog.tsx`).
- Details open in a **drawer** (`DetailsDrawer.tsx`).
- Empty states show a "create your first record" prompt.

---

## 5. Master Data

### 5.1 Categories — `/master-data/categories` (`categories:read` / `categories:write`)

Manage product categories (name + description). Used to organize the product catalog.

### 5.2 Products — `/master-data/products` (`products:read` / `products:write` / `products:delete`)

Product catalog. Fields: code (SKU), name, category, unit, barcode, description, notes.

### 5.3 Suppliers — `/master-data/suppliers` (`suppliers:read` / write / delete)

Supplier directory. Fields: code, name, contact person, email, phone, address (line1/line2,
city, state, postal code, country), tax ID, payment terms, notes.

### 5.4 Customers — `/master-data/customers` (`customers:read` / write / delete)

Customer directory. Fields: name, contact, phone, email, address, **credit limit**
(used by the sales flow).

### 5.5 Warehouses — `/master-data/warehouses` (`warehouses:read` / write)

Physical warehouse records that anchor inventory quantities.

### 5.6 Locations — `/master-data/locations` (`locations:read` / write)

Storage places inside a warehouse (belongs to a warehouse).

> Suggested setup order: Categories → Products → Warehouses → Locations → Suppliers → Customers.

---

## 6. Inventory

Entry requires `inventory:read`. Creating/recording a transfer requires `inventory:transfer`;
approving, completing, and cancelling transfers require `inventory:write`.

### 6.1 Inventory Dashboard — `/inventory/dashboard`

- Low-stock products list
- Negative stock alerts
- Quick links: stock levels, movements, transfers, lot tracking, serial numbers, warehouse layout

### 6.2 Stock Levels — `/inventory/stock-levels`

Per-warehouse quantities: quantity, **reserved**, **available**, and status badge
(متوفر / مخزون منخفض / نفذ من المخزون) based on the product's minimum stock.

### 6.3 Stock Movements — `/inventory/movements`

Ledger of every stock movement (type, product, warehouse, qty, reference type + id, by whom).
You can also record a manual movement from the **تسجيل حركة** form.

### 6.4 Stock Transfers — `/inventory/transfers`

Move stock between warehouses. Lifecycle (enforced by `InventoryService`):

```
draft → approved → completed
  └──→ cancelled (any non-completed status)
```

- **إنشاء تحويل** — requires `inventory:transfer`; choose source warehouse, destination
  warehouse, product(s), notes.
- **موافقة** (approve) — requires `inventory:write`; only `draft` transfers can be approved.
  **A user cannot approve a transfer they created** ("Cannot approve your own transfer") —
  approval requires a different user. Enforced in the service, not just the UI.
- **إكمال** (complete) — requires `inventory:write`; only `approved` transfers can be completed.
  Atomically validates source quantity, decrements the source stock level, increments the
  destination level, and writes both `transfer_out` and `transfer_in` movements in one
  transaction.
- **إلغاء** (cancel) — requires `inventory:write`; completed transfers cannot be cancelled.

### 6.5 Stock Adjustments — `/inventory/adjustments`

Correct quantities after physical count. Fields: product, warehouse, **new quantity**, reason
(تلف damage / خسارة loss / تصحيح العد count correction / استخدام إنتاجي production usage / أخرى).
An adjustment updates the stock level and writes a stock movement
(`movementType: 'adjustment'`, `referenceType: 'stock_adjustment'`) — there is no separate
adjustment collection; the ledger is the record.

### 6.6 Lots — `/inventory/lots`

Batch / lot tracking for expiry-sensitive materials: lot number, product, quantity, warehouse,
expiry date, quality status, quarantine flag.

### 6.7 Serial Numbers — `/inventory/serial-numbers`

Track individual units: serial number, product, warehouse, optional lot, quality, status,
last-scanned timestamp.

### 6.8 Warehouse Layout — `/inventory/warehouse-layout`

Visualize warehouses as **zones** → **bins**. Zone types: تخزين storage, استلام receiving,
شحن shipping, حجر صحي quarantine, التقاط picking, تحضير staging. Add zones and bins with
capacity; utilization is tracked.

---

## 7. Procurement

Entry `procurement:read`; create `procurement:write`; approve `procurement:approve`.

### 7.1 Procurement Dashboard — `/procurement/dashboard`

KPIs: طلبات مفتوحة (open requisitions), أوامر شراء معلقة (pending POs), توصيلات متوقعة
(expected deliveries), إجمالي الإنفاق هذا الشهر (monthly spend).

### 7.2 Requisitions — `/procurement/requisitions`

Internal purchase requests (request number `PR-…`, requester, department, items, date).
Lifecycle (enforced by `ProcurementService`):

```
draft → submitted → approved   (approved requisition can become a PO)
            ├──→ rejected
draft/submitted → cancelled
```

- Submit (`procurement:write`): only `draft` can be submitted.
- Approve / reject (`procurement:approve`): only `submitted`; **cannot approve or reject your
  own requisition**.
- Cancel (`procurement:write`): only `draft` or `submitted`.

### 7.3 Purchase Orders — `/procurement/purchase-orders`

Create a PO against a supplier (number `PO-…`): supplier, items, totals, delivery date.
Lifecycle:

```
draft → approved → sent → completed / partially_received (via goods receipt)
  └──→ cancelled
```

- **موافقة** approve (`procurement:approve`): only `draft`; **cannot approve your own PO**.
- **إرسال** send (`procurement:write`): only `approved`.
- **تعديل** edit: draft stage.
- **إلغاء** cancel (`procurement:write`): not completed/cancelled.
- Posting a goods receipt advances the PO to `completed` (all products fully received) or
  `partially_received` (some quantity still outstanding); further receipts may complete it.

### 7.4 Goods Receipts — `/procurement/goods-receipts`

Record receipt against a **sent** purchase order (number `GR-…`), choose warehouse + quantities.
Lifecycle: `draft → posted / cancelled`.

- Create (`procurement:write`): requires the PO to be `sent`.
- **Post** (`procurement:write`): only `draft` receipts can be posted; posting writes the
  stock-in movements and marks the receipt posted.
- Posted receipts cannot be cancelled.

---

## 8. Production

Entry `production:read`; create `production:write`; approve `production:approve`.

### 8.1 Production Dashboard — `/production/dashboard`

KPIs: قوائم مواد نشطة (active BOMs), أوامر مفتوحة (open orders), مراكز العمل (work centers),
نسبة الإكمال (completion rate).

### 8.2 BOMs (قوائم المواد) — `/production/boms`

Bill of Materials: name, product, **version**, list of components (product, quantity, unit
cost, waste %). Lifecycle: `draft → active → archived`.

- **Activate** (`production:write`): only `draft` BOMs can be activated.
- **Archive** (`production:write`): active or draft BOMs; archived cannot be re-archived.
- Production orders reference a BOM; revisions track versioned changes.

### 8.3 Production Orders — `/production/orders`

Create a manufacturing order (number `PO-…`, same prefix as purchase orders — the numbers are
distinguished by collection): product, BOM, quantity, start/end dates, assigned worker.
Lifecycle (enforced by `ProductionService`):

```
pending → approved → processing → completed
  └──→ cancelled      └──(work stages in_progress / skipped)
```

- **Approve** (`production:approve`): only `pending`; **cannot approve your own order**.
- **Start** (`production:write`): only `approved`; sets stages to `in_progress`.
- **Complete** (`production:write`): only `processing`; consumes BOM materials and completes the
  order.
- **Cancel** (`production:write`): not completed/cancelled.

### 8.4 Work Centers — `/production/work-centers`

Capacity units: name, code, capacity, unit, status (active / maintenance).

### 8.5 Routings — `/production/routings`

Manufacturing steps: name, product, ordered steps.

### 8.6 MRP — `/production/mrp`

Requirements planning: أوامر مخططة (planned orders), المتطلبات الصافية (net requirements),
المخزون المتوقع (projected stock), أوامر متأخرة (late orders).

- Runs generate `MRP-YYYYMMDD-xxx` run numbers; planned orders are created `pending` with a 10%
  safety buffer and 14-day default lead time.
- Planned-order actions: **اعتماد** (approve), **إلغاء** (cancel), and **تحويل إلى طلب شراء**
  (`convertToRequisition` — creates a purchase requisition with requester "MRP System", department
  "Production"; the planned order becomes `converted_to_pr`). Conversion requires `procurement:write`.

---

## 9. Quality

Entry `quality:read`; mutations `quality:write`.

### 9.1 Quality Dashboard — `/quality/dashboard`

Overview of inspections, NCRs, CAPAs.

### 9.2 Inspections — `/quality/inspections`

Schedule and track quality inspections (inspection number `QI-YYYYMMDD-xxx`, type, scheduled date, quantity
inspected, per-item checks). Lifecycle: `scheduled` → **بدء الفحص** (`in_progress`, records
`performedDate`) → **إكمال الفحص** (`completed`, records result, passed/failed/hold quantities) —
or **إلغاء** (`cancelled`). Note: `startInspection` does not validate the prior state.

### 9.3 NCRs — `/quality/ncrs`

Non-Conformance Reports (`NCR-YYYYMMDD-xxx`): severity, source, affected quantity, reported date,
root cause, disposition, actual cost. Lifecycle: `open` → `investigating` (via **تحقيق** root-cause
analysis) → disposition recorded (scrap/rework/use-as-is/return) → **إغلاق** (`closed`, optional
actual cost). Status can also be set directly (`updateNcrStatus`). Drives the corrective-action flow.

### 9.4 CAPAs — `/quality/capas`

Corrective and Preventive Actions (`CAPA-YYYYMMDD-xxx`): type, priority, target date, linked NCR,
root-cause analysis, action items (each `pending` → `completed` with notes). Lifecycle: `open` →
action items completed → auto-advance to `verifying` → **تحقق** (`verifyCapa`): effective
verification sets `effective`, a failed verification returns the CAPA to `open`. Status also settable
directly; setting `closed`/`effective` records `completedDate`.

---

## 10. Assets & Maintenance

Entry `assets:read`; mutations `assets:write`.

### 10.1 Maintenance Dashboard — `/assets/dashboard`

Overview of assets, work orders, spare parts.

### 10.2 Assets — `/assets/list`

Equipment/machinery register.

### 10.3 Work Orders — `/assets/work-orders`

Maintenance tasks (generated from maintenance plans, or created manually): scheduled date,
actual cost, downtime hours, asset, spare parts. Lifecycle (enforced by `MaintenanceService`):

```
scheduled → in_progress → completed
  └──→ cancelled (not completed)
```

- **Start**: only `scheduled` work orders can be started.
- **Complete**: only `in_progress` work orders can be completed.
- **Cancel**: completed work orders cannot be cancelled.

### 10.4 Spare Parts — `/assets/spare-parts`

Consumable parts catalog used in maintenance.

---

## 11. Sales

Entry `sales:read`; create `sales:write`; approve `sales:approve`.

### 11.1 Sales Dashboard — `/sales/dashboard`

Overview of quotations, sales orders, deliveries.

### 11.2 Quotations — `/sales/quotations`

Price quotes to customers: quantity, price, valid-until date. Created as `draft` with an
auto-generated number (`QTE-…`). A quotation can be **converted into a sales order**
(`convertToOrder`) — this creates the order and marks the quotation approved.

### 11.3 Sales Orders — `/sales/orders`

Titled **أوامر البيع**. Created directly or from a quotation (`SO-…` number). Lifecycle
(enforced by `SalesService` + rules):

```
pending → approved → completed
  └──→ cancelled
```

- **Confirm/approve** requires `sales:approve`; only `pending` orders can be confirmed, and the
  order must reference a warehouse (stock is reserved). Unlike transfers/production orders,
  sales-order confirmation is **not** subject to a self-approval restriction — the same user
  who created the order can confirm it, provided they hold `sales:approve`.
- **Cancel** requires `sales:write`; approved orders release their reservations on cancel;
  completed/cancelled orders cannot be cancelled again.
- An order moves to `completed` automatically when all linked deliveries are completed.

### 11.4 Deliveries — `/sales/deliveries`

Despatch records linked to a sales order. **Complete a delivery** to decrement stock and move
the linked sales order to completed. Only deliveries in `pending` status can be completed —
already-completed deliveries are refused ("Only pending deliveries can be completed"). This is
re-checked inside the transaction so two users can't complete the same delivery.

### 11.5 CSV export

List screens (e.g. sales orders) offer a CSV download of the visible/filtered data
(`src/lib/exportCsv.ts`).

---

## 12. Reports — `/reports`

Requires `reports:read`. Tabs: overview, stock, production, quality, procurement.

- Aggregated tables per module.
- **Export buttons** (CSV) are only rendered when you have `reports:export`. Without that
  permission the export controls are hidden entirely.

---

## 13. Documents — `/documents`

Requires `documents:read`; upload/delete `documents:write`.

- Upload documents via the drop-zone (or click to browse).
- **Allowed types**: PDF, DOCX, XLSX, PNG, JPG — max **10 MB**. Anything else is rejected with
  a clear Arabic message.
- Files are stored in a **GitHub repository** (the backend function commits them using the
  `GITHUB_TOKEN` / `GITHUB_OWNER` / `GITHUB_REPO` environment variables) — not in Firestore.
- **Download** opens the file; **delete** permanently removes it from GitHub (confirmed first).
- Inline preview is available for supported types; otherwise use download.

---

## 14. Admin

### 14.1 Users — `/users` (`users:read` / `users:write` / `users:delete`)

Create, edit, deactivate/activate, delete, and re-role users.

- **إضافة مستخدم** — name, email, password (min 8 chars), role, phone. User creation runs through
  a **backend function** (`api/users/create.ts`) because Firebase Auth users can't be created
  from the browser SDK with full permissions.
- **Role assignment is validated** (`api/lib/roles.ts`): only the `owner` can bootstrap elevated
  roles; granting elevated roles requires `roles:write`. Invalid role IDs are rejected.
- Toggle active/inactive — inactive users cannot sign in.

### 14.2 Roles — `/roles` (`roles:read` / `roles:write`)

See section 3.4.

### 14.3 Audit Logs — `/audit-logs` (`audit:read`)

Searchable history of system actions: action, resource, user, email, timestamp, details.
Filters by action/user/resource; **تحديث** refresh, **مسح الفلاتر** clear filters.

---

## 15. Settings

### 15.1 Profile — `/settings/profile`

View your name, email, role, creation date. Edit your display name and phone
(**تعديل الملف الشخصي**).

### 15.2 Change Password — `/settings/password`

Enter current + new password (min 8 chars) + confirmation. The service re-authenticates you
with the current password first, then updates the password. Validation messages (Arabic):
incorrect current password, new password too weak, and "please log out and log in again before
changing your password" if your session is too old (`auth/requires-recent-login`).
After a successful change you stay signed in.

### 15.3 Notifications — `/settings/notifications`

List of notifications with unread count. Actions: **تحديد كمقروء** (mark read), **تحديد الكل
كمقروء** (mark all read), **مسح الكل** (clear all). Unread items are highlighted.

---

## 16. Backend Reference

### 16.1 Security model (Firestore rules — `firestore.rules`)

- Auth required for every collection read/write (`isAuth`).
- Access is derived from the user's **role document** (`hasPerm(roleId, 'perm')`).
- Helpers: `roleDoc(uid)`, `hasPerm`, `hasAnyPerm`, `hasAllPerms`, `isOwner`, `isSelf`,
  `notSelfApprove`, `validTransition(from, to)`.
- **Ownership**: documents store `createdBy`; users can only mutate their own records, except
  admins and shared records.
- **Approval segregation**: for transfers, requisitions, purchase orders, and production
  orders, the approver must be a different user from the creator (`notSelfApprove`).
  Sales orders are the exception — confirmation requires `sales:approve` but is not
  self-approval-restricted.
- **Status transitions**: writes that change status are validated against allowed transitions
  (e.g. sales orders: pending → approved → completed / cancelled).

### 16.2 Serverless functions (`api/`)

| Function | Method | Purpose | Guards |
|---|---|---|---|
| `api/users/create.ts` | POST | Create Firebase Auth user + profile doc | `users:write`, role validation |
| `api/users/update-role.ts` | POST/PUT | Change a user's role | `roles:write`, elevated-role validation |
| `api/documents/upload.ts` | POST | Commit a document to the GitHub repo | `documents:write`, type/size checks |
| `api/documents/download.ts` | GET | Fetch a document from the GitHub repo | `documents:read` |
| `api/documents/delete.ts` | POST | Delete a document from the GitHub repo | `documents:write` |

Authentication for functions: `verifyAuth` in `api/lib/auth.ts` validates the Firebase ID
Bearer token with firebase-admin; `requirePermission` loads the caller's role and checks the
permission (owner bypasses).

### 16.3 Environment variables

| Variable | Used by |
|---|---|
| `FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`, `FIREBASE_PRIVATE_KEY` | firebase-admin initialization |
| `GITHUB_TOKEN`, `GITHUB_OWNER`, `GITHUB_REPO` | document storage functions |

### 16.4 Data collections

44 collections are declared in `src/constants/collections.ts`:

- Identity: `users`, `roles`, `audit_logs`, `notifications`
- Master data: `categories`, `products`, `suppliers`, `customers`, `warehouses`, `locations`
- Inventory: `stock_levels`, `stock_movements`, `stock_transfers`, `stock_lots`,
  `serial_numbers`, `warehouse_zones`, `warehouse_bins`
- Procurement: `purchase_requisitions`, `purchase_orders`, `goods_receipts`
- Production: `boms`, `bom_revisions`, `production_orders`, `production_routings`,
  `production_stages`, `work_centers`, `mrp_runs`, `mrp_results`, `mrp_planned_orders`
- Quality: `quality_inspections`, `ncrs`, `capas`, `quality_metrics`
- Assets: `assets`, `maintenance_plans`, `maintenance_work_orders`, `spare_parts`,
  `spare_part_usage`
- Sales: `quotations`, `sales_orders`, `deliveries`
- Docs: `documents`

Full schema in `docs/FIRESTORE-SCHEMA.md`.

---

## 17. Troubleshooting & FAQ

| Symptom | Cause / action |
|---|---|
| Login fails with an error banner | Wrong email/password; or account deactivated; check your email inbox for the password-reset link. |
| Signed in but no menu items visible | No role assigned. Ask an admin to assign a role (Users screen). |
| "فشل تسجيل الدخول" | Backend auth failure — verify the Firebase project configuration / emulator setup. |
| Upload rejected | File >10 MB or not in allowed types (PDF/DOCX/XLSX/PNG/JPG). |
| "Cannot approve your own transfer" / "Only pending deliveries can be completed" | Segregation-of-duties / state rules — a different user must approve, or the record is already processed. |
| CSV export button missing | Your role lacks `reports:export`. |
| Deleting a document warns about GitHub | Documents live in the GitHub repo; deletion is permanent. |
| Rules errors in console ("permission denied") | The signed-in user's role lacks the permission for that action. |
| Everything returns "missing or insufficient permissions" | Usually the security rules are stricter than the UI — confirm role permissions in Roles screen. |

---

## 18. Developer Quick-Reference

| Task | Command |
|---|---|
| Install | `npm install` |
| Dev server | `npm run dev` |
| Type-check + build | `npm run build` (runs `tsc -b` then `vite build`) |
| Lint | `npm run lint` |
| Unit tests (Vitest) | `npm run test` (`vitest run`) |
| Seed emulator data | `npm run seed:emulator` (`tsx scripts/seed-emulator.ts`) |
| E2E tests | `npm run test:e2e` (`firebase emulators:exec --project elhamd-erp-b755a --only auth,firestore "tsx scripts/seed-emulator.ts && playwright test"`) |
| Seed roles | `npx tsx scripts/seed-roles.ts` (see `docs/ROLE-SEEDING.md`) |
| Bootstrap owner | `npx tsx scripts/bootstrap-owner.ts` (see §2.3) |
| Deploy | Vercel: pushes to `main` auto-deploy; SPA rewrites + security headers in `vercel.json`. The `api/` serverless functions and the Firestore rules/indexes are deployed with `firebase deploy --only firestore` (functions are Vercel, not Firebase Functions) |

---

## 19. Verification History (2026-08-01)

- 171 unit tests (Vitest) + 110 emulator rule tests pass (SecurityRules covers users, roles,
  approvals, sales-order transitions, ownership, documents).
- `tsc -b`, `eslint`, and `npm run build` all pass (only a pre-existing chunk-size warning).
- Approval segregation verified end-to-end: transfer self-approval blocked, delivery
  double-completion blocked, production-order self-approval blocked (sales confirmation is
  intentionally not self-approval-restricted).
