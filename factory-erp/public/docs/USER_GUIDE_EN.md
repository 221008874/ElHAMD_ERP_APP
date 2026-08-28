# User Guide — ELHAMD ERP

> **Who is this for?** Anyone who uses the system daily: warehouse, purchasing, production, sales, quality, maintenance, accounting.  
> **No technical knowledge needed.** Follow the steps in order. Every button name matches the screen.

| Info             | Details                                                      |
| ---------------- | ------------------------------------------------------------ |
| **Language**     | English (Arabic UI — English labels shown where they appear) |
| **Version**      | v1.0.0-rc1 — last updated 2026-08-28                         |
| **Reading time** | 12 minutes (or 30 seconds for Quick Start)                   |
| **Support**      | System admin → Users screen                                  |

---

## Quick Start — 30 Seconds

```
1. Open the URL → enter email + password → Sign in
2. Left sidebar → pick your section (e.g., Inventory → Stock Levels)
3. Search: type in the search box at the top of the table
4. Create: blue "Add …" button or floating + at bottom-right
5. Save: fill fields marked * then click Save
```

> 💡 **Don't see a section in the sidebar?** You don't have permission. Ask your admin.

---

## 1. Sign In / Out

### 1.1 Sign in
1. Open the system URL — you'll see the **Login** page.
2. Enter the **email** and **password** your admin gave you.
3. Click **Sign in** — you'll land on the **Dashboard**.

> 🔒 First time? Your password is temporary — change it via **Settings → Change Password**.

### 1.2 Forgot password
1. Click **"Forgot password?"** below the sign-in button.
2. A reset link is sent to your email.
3. Open the link and choose a new password (**at least 8 characters**).

### 1.3 Sign out
- Click your **name** at the bottom of the sidebar → **Sign out**.
- Or just close the tab — sessions expire automatically after inactivity.

---

## 2. What the Screen Looks Like

Three fixed areas after login:

| Area          | Where     | What it does                                                |
| ------------- | --------- | ----------------------------------------------------------- |
| **Sidebar**   | Left side | All modules. Sections you lack permission for are hidden.   |
| **Top bar**   | Top       | Notification bell (refreshes every 30s), light/dark toggle. |
| **Work area** | Center    | Content of the page you selected.                           |

**Top bar details:**
- **Bell:** Red badge = unread count. Click → last 10 notifications → **Mark all as read** or **View all** for the full page. Clicking a notification marks it read and navigates to its source.
- **Mobile:** ☰ button top-left opens/closes the sidebar.

---

## 3. Basics — Works the Same on Every Screen

Every list screen (products, suppliers, orders…) behaves identically. Learn once:

### 3.1 Create a new record
**Two ways — same result:**
- **A.** Blue **"Add …"** button above the list, or
- **B.** Floating **+** button bottom-right (quick-create menu — shows only what you're allowed to create).

**Steps:**
1. Click Add → a **popup window** appears.
2. Fill fields marked with **red * ** (required).
3. Click **Save** at the bottom.
4. The new record appears in the table immediately with a success toast at the bottom.

### 3.2 Edit, delete, view details

| Action           | How                                               | Note                                                       |
| ---------------- | ------------------------------------------------- | ---------------------------------------------------------- |
| **Edit**         | Click **pencil icon** in the row                  | Same popup with current values                             |
| **Delete**       | Click **trash icon** → **Confirm**                | ⚠️ Cannot be undone                                        |
| **View details** | Click **eye icon** or click the **row itself**    | Slides in a **side panel** from the right with all details |
| **Copy code**    | Click the **record code/number** inside the panel | Auto-copies to clipboard                                   |

### 3.3 Search, sort, pages
- **Search:** **Search...** box above the table — results filter as you type. Clear it to see all.
- **Filter:** Some screens have filters above the table (status, date, warehouse).
- **Sort:** Click a **column header** to sort ascending/descending.
- **Pages:** Bottom of table: **Previous / Next / page numbers** + **Rows per page** dropdown (10 / 25 / 50 / 100).

> **Golden rule:** Red fields are required. Error messages appear directly under the field in Arabic.

---

## 4. Roles — Why Don't I See Some Buttons?

- Each user has a **role** (e.g., warehouse clerk, purchasing officer).
- A role = list of **permissions**. The UI **hides** what you lack; the server **blocks** it even if you try.
- **Owner `owner`** bypasses all checks (created via command line only).

**Key permissions at a glance:**

| Area                  | Read               | Write               | Approve / Special     |
| --------------------- | ------------------ | ------------------- | --------------------- |
| Products / Categories | `products:read`    | `products:write`    | `products:delete`     |
| Suppliers / Customers | `suppliers:read`   | `suppliers:write`   | delete                |
| Inventory             | `inventory:read`   | `inventory:write`   | `inventory:transfer`  |
| Purchasing            | `procurement:read` | `procurement:write` | `procurement:approve` |
| Production            | `production:read`  | `production:write`  | `production:approve`  |
| Sales                 | `sales:read`       | `sales:write`       | `sales:approve`       |
| Reports               | `reports:read`     | —                   | `reports:export`      |

> Need access? **Ask your admin** → **Users** screen.

---

## 5. Module Guide — What to Do Where

### 📦 Inventory — `inventory:read` to enter

| Screen                | When to use it                                                                               | Path                          |
| --------------------- | -------------------------------------------------------------------------------------------- | ----------------------------- |
| **Dashboard**         | Quick alerts: low/negative stock, running orders                                             | `/inventory/dashboard`        |
| **Stock Levels**      | Qty per product per warehouse: **Qty / Reserved / Available** + badge (In stock / Low / Out) | `/inventory/stock-levels`     |
| **Stock Movements**   | Full log: In, Out, Transfer, Adjustment — with date & user                                   | `/inventory/movements`        |
| **Stock Transfers**   | Move between warehouses                                                                      | `/inventory/transfers`        |
| **Stock Adjustments** | Correct after count: enter **correct qty + reason** (damage / loss / count correction ...)   | `/inventory/adjustments`      |
| **Lots**              | Materials with expiry: lot number, qty, expiry                                               | `/inventory/lots`             |
| **Serial Numbers**    | Track piece-by-piece with unique serial                                                      | `/inventory/serial-numbers`   |
| **Warehouse Layout**  | Zones (receive/store/ship/quarantine) → bins with capacity                                   | `/inventory/warehouse-layout` |

**Transfer lifecycle — important:**
```
Draft → Approved → Completed
      ↘ Cancelled  [only if not completed]
```
- **Create:** `inventory:transfer` — pick source, destination, items.
- **Approve:** `inventory:write` — only `Draft`, **you cannot approve your own transfer**.
- **Complete:** `inventory:write` — only `Approved` — atomically decrements source and increments destination.
- **Cancel:** Cannot cancel a completed transfer.

---

### 🛒 Purchasing — `procurement:read` / `write` / `approve`

| Screen                    | When to use                                   | Lifecycle                                                                      |
| ------------------------- | --------------------------------------------- | ------------------------------------------------------------------------------ |
| **Dashboard**             | Open requisitions, pending POs, monthly spend | —                                                                              |
| **Purchase Requisitions** | Internal request to buy                       | `Draft → Submitted → Approved → (becomes PO)` <br> `→ Rejected` or `Cancelled` |
| **Purchase Orders**       | Formal order to supplier (`PO-…`)             | `Draft → Approved → Sent → Completed / Partially Received`                     |
| **Goods Receipts**        | Record actual receipt against a PO (`GR-…`)   | `Draft → Posted` or `Cancelled`                                                |

**Quick rules:**
- **Submit requisition:** only `Draft` → `Submitted`.
- **Approve/Reject:** only `Submitted`, with `procurement:approve`, **not the requester**.
- **Approve PO:** only `Draft`, not the orderer.
- **Send PO:** only `Approved`.
- **Post receipt:** `Draft` receipt against a `Sent` PO — writes **In** movement and updates PO status automatically.

> A posted receipt cannot be cancelled.

---

### 🏭 Production — `production:read` / `write` / `approve`

| Screen                       | Purpose                                                                          |
| ---------------------------- | -------------------------------------------------------------------------------- |
| **Dashboard**                | Active BOMs, open orders, work centers                                           |
| **BOMs (Bill of Materials)** | Product recipe: components + qty + waste % — **one active version per product**  |
| **Production Orders**        | Actual manufacturing order                                                       |
| **Work Centers**             | Machines/stations with capacity and status (active/maintenance)                  |
| **Routings**                 | Ordered manufacturing steps                                                      |
| **MRP**                      | Auto-calculates what & when is needed, creates planned orders `MRP-YYYYMMDD-xxx` |

**BOM lifecycle:** `Draft → Active → Archived` — **Revisions** button shows history `v1, v2...` and lets you create a new revision.

**Production order lifecycle:**
```
Pending → Approved → In Progress → Completed
                    ↘ Cancelled
```
1. **Create:** pick product + BOM + qty + dates.
2. **Approve:** `production:approve` — not the creator.
3. **Start:** `production:write` — only `Approved` → becomes `In Progress` and opens first stage.
4. **Complete:** only `In Progress` → consumes materials, produces qty, auto-creates accounting entries:
   - F1 Material, F2 Labor, F3 Overhead, F4 Finished Goods, F5 Variance

> MRP safety margin: 10%, default lead time 14 days. **Convert planned order → Purchase Requisition** needs `procurement:write`.

---

### ✅ Quality — `quality:read` / `quality:write`

| Screen                    | When                                                                                                |
| ------------------------- | --------------------------------------------------------------------------------------------------- |
| **Dashboard**             | Overview: inspections, NCRs, CAPAs                                                                  |
| **Inspections**           | `QI-YYYYMMDD-xxx` — `Scheduled → In Progress → Completed` (pass/fail/hold qty) or `Cancelled`       |
| **NCR (Non-Conformance)** | `NCR-YYYYMMDD-xxx` — `Open → Investigating → Action (scrap/rework/use-as-is/return) → Closed`       |
| **CAPA (Corrective)**     | `CAPA-YYYYMMDD-xxx` — action items `Pending → Completed` → `Verify` → `Effective` or back to `Open` |

---

### 🔧 Assets & Maintenance — `assets:read` / `assets:write`

| Screen          | Purpose                                                                               |
| --------------- | ------------------------------------------------------------------------------------- |
| **Assets**      | Equipment register (name, code, location, status)                                     |
| **Work Orders** | Maintenance task: `Scheduled → In Progress → Completed (+ parts used)` or `Cancelled` |
| **Spare Parts** | Consumable catalog — stock auto-deducted on work order completion                     |

> On **Complete** work order: pick parts & qty → system logs to `spare_part_usage` and deducts stock.

---

### 💰 Sales — `sales:read` / `sales:write` / `sales:approve`

| Screen           | Purpose                                                                   |
| ---------------- | ------------------------------------------------------------------------- |
| **Quotations**   | `QTE-…` — `Draft` → **Convert to Sales Order** (quote becomes `Approved`) |
| **Sales Orders** | `SO-…` — `Draft → Pending → Approved → Completed` or `Cancelled`          |
| **Deliveries**   | `DEL-…` — `Draft → Completed` (decrements stock)                          |

**Key rules:**
- **Confirm Sales Order** (`sales:approve`): only `Pending`, needs `warehouseId` → **reserves stock** (unavailable to others). Cancellation releases it.
- **Complete delivery:** only `Pending` → checks stock, decrements, writes `out` movement, may auto-complete the sales order.

---

### 📊 Reports — `reports:read` (+ `reports:export` to export)

**Path:** `/reports` — 5 tabs: Overview, Inventory, Production, Quality, Purchasing.

- Each tab supports **search & filters** at the top.
- **Export CSV** button appears only with `reports:export`.
- Export respects current filters. For large datasets (>10k rows) server-side export is preferred.

**Accounting reports** (separate): `/accounting/reports` — General Ledger, Trial Balance, Income Statement, Balance Sheet, Cash Flow.

---

### 📄 Documents — `documents:read` / `documents:write`

1. On any screen, click **Upload** (paperclip) or drag the file onto the drop zone.
2. **Allowed:** PDF, Word, Excel, Images — **max 10 MB**.
3. File is uploaded to a **private GitHub repo** via Vercel functions (`api/documents/*`) and a row is saved in the `documents` collection.
4. Click filename to **download**, trash icon to **delete** (with confirmation).

> ❌ Upload failed? Usually >10 MB or unsupported type — convert to PDF.

---

### ⚙️ Settings

| Page                                | What it does                                                              | Path                                         |
| ----------------------------------- | ------------------------------------------------------------------------- | -------------------------------------------- |
| **Profile**                         | View name/email/role — edit display name & phone                          | `/settings/profile`                          |
| **Change Password**                 | Current + new (8+) + confirm — may require re-login                       | `/settings/password`                         |
| **Notifications**                   | All notifications — **Read** / **Mark all as read** / **Clear all**       | `/settings/notifications`                    |
| **General Settings** _(admin only)_ | Company name, logo, currency, default warehouse, **Allow Negative Stock** | `/settings/general` — needs `settings:write` |

---

## 6. Administration (Admin Only)

| Screen         | Permission                   | Purpose                                                                                                                                   |
| -------------- | ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| **Users**      | `users:read` / `users:write` | Create user (via `api/users/create`), edit, disable, delete, **change role** (`api/users/update-role` needs `roles:write` for high roles) |
| **Roles**      | `roles:read` / `roles:write` | View/create/edit/delete custom roles — system roles are protected                                                                         |
| **Audit Logs** | `audit:read`                 | Every create/update/delete: who, what, when, where — with filters and export                                                              |

---

## 7. Common Issues & Quick Fixes

| Problem                              | Cause                        | Fix                                                                  |
| ------------------------------------ | ---------------------------- | -------------------------------------------------------------------- |
| **"No permission"**                  | Role lacks it                | Ask admin — **Users** screen                                         |
| **Approve/Post button disabled**     | Record not in required state | Check **lifecycle** above (e.g., transfer must be `Draft`)           |
| **"Cannot approve your own record"** | Separation of duties         | Ask a colleague with approve permission                              |
| **Document upload failed**           | >10 MB or unsupported type   | Compress or convert to PDF                                           |
| **Search returns nothing**           | Typo or active filter        | Clear search and filters                                             |
| **Blank page / load error**          | Network or expired session   | Refresh `F5` → sign out/in → if persists, send screenshot to support |

---

## 8. Daily Tips

1. **Start with Dashboard in the morning** — check red alerts (low, negative, open NCRs).
2. **Use the floating +** for quick create — faster than sidebar navigation.
3. **Don't leave drafts hanging** — complete them (Approve/Post/Complete) so they appear in reports and accounting.
4. **Write a reason for every adjustment** — essential for audit.
5. **Review Audit Logs** after daily/weekly close.

---

## 9. Glossary

| Term                     | Meaning                                 |
| ------------------------ | --------------------------------------- |
| **Draft**                | New — editable/cancellable              |
| **Posted**               | Accounting-locked — cannot be changed   |
| **Completed**            | Process finished                        |
| **Reserved**             | Qty allocated to an order — unavailable |
| **Available**            | `Qty − Reserved`                        |
| **Variance**             | Expected vs actual cost difference      |
| **Separation of Duties** | Creator ≠ Approver                      |

---

## 10. Daily Checklist — Print It

```
☐ Opened system & reviewed Dashboard alerts
☐ Completed pending tasks in my area (approvals, posts, completions)
☐ Recorded stock movements/adjustments for today
☐ Checked running production/maintenance orders
☐ Verified invoices/deliveries processed correctly
☐ Logged out if on shared device
```

---

**Support:** Login/permission → System admin · Numbers/accounting → Accountant · Weird behavior → Support with screenshot.

> *This guide was built from the actual source code and reflects the real system behavior as of this date.*
