# ELHAMD ERP — Simple User Guide

> **Who is this for?**  
> Any employee using the system daily: Warehouse, Purchasing, Production, Sales, Maintenance, Quality, Accounting.  
> No technical knowledge needed — just follow the steps in order.

---

## 1. Getting Started

### 1.1 First Login
1. Open the system URL in your browser
2. You'll see the **Login** page
3. Enter your **email** and **password** (provided by your manager)
4. Click **Sign In**
5. You'll land on the **Dashboard** (main page)

### 1.2 Forgot Password?
- Click **"Forgot password?"** below the login button
- A reset link will be sent to your email
- Follow the link and choose a new password (minimum 8 characters)

### 1.3 Logging Out
- Click your **name** at the bottom of the left sidebar
- Choose **"Log out"**
- Or simply close the browser tab — sessions expire automatically after inactivity

---

## 2. Understanding the Main Screen

After login, you'll see three main areas:

| Area | Location | What It Contains |
|------|----------|------------------|
| **Left Sidebar** | Left side | All system modules (Inventory, Purchasing, Production, Sales, Quality, Assets, Reports, Settings) |
| **Top Bar** | Top of screen | Notification bell, theme toggle (light/dark), your name |
| **Work Area** | Center | Content of the page you selected from the sidebar |

> **Note:** Don't see a section in the sidebar? You don't have permission for it. Ask your manager.

---

## 3. Most Common Daily Tasks

### 3.1 Creating a New Record (Any Type)
On every list screen, there's a blue **"Add [Record Name]"** button (e.g., "Add Product", "Add Supplier")  
Or use the **floating button** at bottom-right (blue circle with **+**) — opens a quick-create menu for all types.

**Steps to create:**
1. Click the add button
2. A **modal window** (popup) opens with required fields
3. Fill in fields marked with **red asterisk (*)** — these are mandatory
4. Click **"Save"** at bottom of window
5. The new record appears in the list immediately

### 3.2 Editing an Existing Record
1. Find the record in the list (use the **search box** at top)
2. Click the **pencil icon** (Edit) in that row
3. Make changes in the popup window
4. Click **"Save"**

### 3.3 Deleting a Record
1. Click the **trash icon** in the row
2. A **confirmation dialog** appears — click **"Yes, delete"** to confirm
> ⚠️ Deletion is permanent and cannot be undone

### 3.4 Viewing Details
- Click the **eye icon** or click anywhere on the **row itself**
- A **side panel** slides in from the right showing all record details

---

## 4. Module-by-Module Guide (What to Do Where)

### 📦 Inventory
| Screen | When to Use |
|--------|-------------|
| **Dashboard** | Quick view: low stock alerts, negative stock, running production orders |
| **Stock Levels** | See quantity per product per warehouse (Qty, Reserved, Available) |
| **Stock Movements** | Complete log of every movement: In, Out, Transfer, Adjustment — with date & user |
| **Stock Transfers** | Move goods between warehouses (Draft → Approve → Complete) |
| **Stock Adjustments** | Correct quantity after physical count (enter correct qty + reason) |
| **Lots/Batches** | Track materials with expiry dates (lot number, qty, warehouse, expiry) |
| **Serial Numbers** | Track individual pieces by unique serial number |

> **Tip:** Transfers need **approval by another user** — you cannot approve your own transfer.

---

### 🛒 Purchasing
| Screen | When to Use |
|--------|-------------|
| **Dashboard** | Summary: open requisitions, pending POs, expected deliveries, monthly spend |
| **Purchase Requisitions** | Internal request to buy (Draft → Submit → Approve → becomes Purchase Order) |
| **Purchase Orders** | Formal order to supplier (Draft → Approve → Send → Receive) |
| **Goods Receipts** | Record receiving goods against a PO (Draft → Post) |

> **Rule:** You cannot approve a requisition/PO you created yourself — another user with approve permission must do it.

---

### 🏭 Production
| Screen | When to Use |
|--------|-------------|
| **Dashboard** | Summary: active BOMs, open orders, work centers, completion rate |
| **BOMs (Bill of Materials)** | Product recipe: components & quantities — one active version per product |
| **Production Orders** | Actual manufacturing order (Pending → Approve → In Progress → Complete) |
| **Work Centers** | Machines/workstations with capacity |
| **Routings** | Manufacturing steps in sequence |
| **MRP (Material Requirements Planning)** | Auto-calculates what's needed & when, creates planned orders |

**Production Order Flow:**
1. **Create** → Select product, BOM, quantity, dates
2. **Approve** (needs `production:approve` permission, not you)
3. **Start** → Changes status to "In Progress"
4. **Complete** → Consumes raw materials, produces finished goods, auto-creates accounting entries:
   - F1: Material Issue (Dr WIP / Cr Inventory)
   - F2: Labor (Dr WIP / Cr Labor Clearing)
   - F3: Overhead (Dr WIP / Cr Mfg Overhead)
   - F4: Finished Goods Receipt (Dr FG / Cr WIP)
   - F5: Variance (Dr/Cr Variance Account)

---

### ✅ Quality
| Screen | When to Use |
|--------|-------------|
| **Dashboard** | Overview of inspections, NCRs, CAPAs |
| **Inspections** | Schedule & perform quality checks (Scheduled → In Progress → Complete with pass/fail/hold qty) |
| **NCRs (Non-Conformance Reports)** | Record a quality issue (Open → Investigation → Action → Close) |
| **CAPAs (Corrective/Preventive Actions)** | Plan to fix root cause & prevent recurrence (Action items → Verify → Effective) |

---

### 🔧 Assets & Maintenance
| Screen | When to Use |
|--------|-------------|
| **Dashboard** | Overview of assets, work orders, spare parts |
| **Assets** | Equipment/machinery register (name, tag, location, status) |
| **Work Orders** | Maintenance tasks (Scheduled → In Progress → Complete with spare parts used) |
| **Spare Parts** | Catalog of consumable parts used in maintenance with stock levels |

> **When completing a work order:** Select spare parts used → system auto-deducts from stock & logs usage.

---

### 💰 Sales
| Screen | When to Use |
|--------|-------------|
| **Dashboard** | Overview of quotations, sales orders, deliveries |
| **Quotations** | Price quotes to customers → can convert directly to Sales Order |
| **Sales Orders** | Customer order (Pending → Approve/Confirm → Complete) |
| **Deliveries** | Record shipment to customer → auto-decrements stock |

> **Important:** Confirming a Sales Order **reserves stock** (no one else can take it). Cancellation releases the reservation.

---

### 📊 Reports
- Requires `reports:read` permission
- Tabs: Overview, Inventory, Production, Quality, Purchasing
- Each report has **Export CSV** button (if you have `reports:export`)
- Data reflects whatever filters you've applied at top

---

### 📄 Documents
- Needs `documents:read` to view, `documents:write` to upload/delete
- Drag & drop or click to select — **Allowed: PDF, Word, Excel, Images (max 10 MB)**
- Files stored in **GitHub** (not in database) — secure & backed up
- Click filename to **download**, trash icon to **delete** (with confirmation)

---

### ⚙️ Settings (For Everyone)
| Page | What It Does |
|------|--------------|
| **Profile** | View your name, email, role — edit display name & phone |
| **Change Password** | Enter current + new (8+ chars) + confirm — may ask to re-login |
| **Notifications** | See all notifications, mark read individually or "Mark all read" / "Clear all" |

> **General Settings** (Admin only): Company info, currency, default warehouse, stock alerts, **Allow Negative Stock** (important toggle — only enable if you know what you're doing)

---

## 5. Common Issues & Fixes

| Problem | Solution |
|---------|----------|
| **"No permission" / "Access denied"** | Ask your manager to assign you the right role |
| **Approve/Post button disabled** | Record isn't in the right state (e.g., must be "Draft" to post) |
| **"Cannot approve your own record"** | System rule — another user with approve permission must do it (separation of duties) |
| **Document upload failed** | File > 10 MB or wrong type — convert to PDF |
| **Search returns no results** | Check spelling, or clear search to see all |
| **Page won't load / shows error** | Refresh (F5) or log out & back in — if persists, contact support with screenshot |

---

## 6. Handy Shortcuts

| Action | Shortcut |
|--------|----------|
| Quick search in list | Type in **search box** at top of sidebar or table |
| Sort table | Click any **column header** |
| Filter table | Use filter dropdowns above table |
| Page through results | **Previous / Next / Page numbers** at bottom of table |
| Change rows per page | Dropdown next to pagination (10, 25, 50, 100) |
| Copy record number | Click the **record code/number** in side panel — auto-copies |

---

## 7. Daily Tips

1. **Check Dashboard each morning** — see alerts (low stock, overdue orders, open NCRs)
2. **Use the floating (+) button** bottom-right for quick creation — saves navigation time
3. **Don't leave records in "Draft" too long** — complete them (Approve/Post/Complete) so they appear in reports
4. **Always enter a reason** for adjustments/corrections — critical for audit trail
5. **When in doubt** — check **Audit Logs** (`/audit-logs` if permitted) or ask Accounting/Manager

---

## 8. Key Terms Explained Simply

| Term | Plain English Meaning |
|------|----------------------|
| **Draft** | New record, not finalized — you can still edit/delete |
| **Posted** | Accounting entry locked — cannot change, already in books |
| **Completed** | Process finished (production, delivery, maintenance) |
| **Reserved** | Qty set aside for a sales/production order — not available for others |
| **Available** = Total Qty − Reserved |
| **Variance** | Difference between expected cost and actual cost in production |
| **Separation of Duties** | Rule: Creator ≠ Approver (for control) |

---

## 9. Who to Ask for Help

| Situation | Contact |
|-----------|---------|
| Login / password issues | System Admin / IT Support |
| Missing permission for a module | System Admin (Users screen) |
| Wrong numbers / accounting | Accountant / Finance Lead |
| Weird system behavior | IT Support — send screenshot |
| Feature request / improvement | System Admin or Product Owner |

---

## 10. Daily Checklist (Print & Keep Handy)

```
☐ Opened system & reviewed Dashboard alerts
☐ Completed pending tasks in my area (approvals, posts, completions)
☐ Recorded any stock movements/adjustments from today
☐ Checked running production/maintenance orders
☐ Verified invoices/deliveries processed correctly
☐ Logged out if on shared computer
```

---

**Last Updated:** 2026-08-21  
**System Version:** v1.0.0-rc1  
**UI Language:** Arabic (RTL) — English labels shown where they appear in-app

> **Remember:** The system is built to make your work faster and more accurate. If a step feels complicated or unclear, there's usually a simpler way — tell us and we'll improve it together.