# UX Complexity — Workflow Before/After

**Application:** ELHAMD ERP (factory-erp)
**Scope:** Five major workflows with current (before) and proposed (after) states
**Evidence:** File paths and line numbers from source inspection

---

## Workflow 1: Create and Run a Production Order

### Before (Current State)

**User:** Production operator / supervisor
**Goal:** Produce 1,000 units of a product

| Step | Screen | Action | Decision/Entry |
|------|--------|--------|----------------|
| 1 | Master Data → Products | Verify product exists | None (lookup) |
| 2 | Production → BOMs | Verify active BOM exists | None (lookup) |
| 3 | Production → Work Centers | Verify work centers active | None (lookup) |
| 4 | Production → Production Orders | Click "أمر إنتاج جديد" | — |
| 5 | Production Order Form | Select product | Product |
| 6 | Production Order Form | Select BOM | BOM version |
| 7 | Production Order Form | Select warehouse | Warehouse (required) |
| 8 | Production Order Form | Enter quantity | Quantity |
| 9 | Production Order Form | Optional: cost center, assignee, dates | 4 optional fields |
| 10 | Production Order Form | Click "إنشاء" | — |
| 11 | Production Orders list | Wait for supervisor to approve | — |
| 12 | Supervisor: Production Orders | Click "اعتماد" | Approval |
| 13 | Operator: Production Orders | Click "بدء" | Start |
| 14 | Operator: Production Order Detail | Enter good output + scrap | Quantities |
| 15 | Operator: Production Order Detail | If over limit: check override + reason | Override + reason text |
| 16 | System | Posts costs + journal entries | Automatic |

**Total:** 16 steps, 5 manual selections, 2 role handoffs (operator→supervisor→operator), 1 conditional override

**Problems (evidence):**
- `src/modules/production/schemas/productionOrderSchema.ts:4-5` — productId and bomId both required with no defaults
- `src/modules/production/schemas/productionOrderSchema.ts:20` — warehouseId required, no default suggested
- `src/modules/production/components/OverproductionOverride.tsx:62-66` — overproduction block discovered at completion, not at entry
- `src/modules/production/pages/ProductionOrdersPage.tsx` — no bulk create, no default warehouse

---

### After (Proposed State)

| Step | Screen | Action | Decision/Entry |
|------|--------|--------|----------------|
| 1 | Dashboard → "أمر إنتاج جديد" (quick create) | Open production order dialog | — |
| 2 | Production Order Form | Select product | Product |
| 3 | Production Order Form | BOM auto-suggested (active version for product) | Confirm or change |
| 4 | Production Order Form | Warehouse auto-suggested (default from settings/product) | Confirm or change |
| 5 | Production Order Form | Enter quantity | Quantity |
| 6 | Production Order Form | Click "إنشاء واعتماد" (create + submit for approval) | — |
| 7 | Supervisor: Approvals inbox | Click "اعتماد" on production order | Approval |
| 8 | Operator: Production Orders | Click "بدء" | Start |
| 9 | Operator: Production Order Detail | Enter good output + scrap | Quantities |
| 10 | System | Shows expected cost + variance before confirm; flags overproduction before entry | Automatic guidance |
| 11 | Operator | Click "إكمال" | Complete |

**Total:** 11 steps, 3 manual selections (down from 5), 2 role handoffs, overproduction flagged before entry

**Improvements:**
- Quick create from dashboard (eliminates 3 navigations)
- Auto-suggest BOM and warehouse from product (eliminates 2 lookups)
- Combined "create + submit for approval" (eliminates separate approve screen visit)
- Cost/overproduction visibility before completion (prevents blocked completion)

**Business rules preserved:** Approval still required; overproduction still needs `production:approve` + reason; BOM snapshot still frozen at creation.

---

## Workflow 2: Purchase Requisition to Goods Receipt

### Before (Current State)

**User:** Procurement clerk → Warehouse receiver → Accounts payable
**Goal:** Order and receive 100 widgets from a supplier

| Step | Screen | Action | Decision/Entry |
|------|--------|--------|----------------|
| 1 | Procurement → Requisitions | Click "طلب شراء جديد" | — |
| 2 | Requisition Form | Select department | Department |
| 3 | Requisition Form | Add line: product, quantity, unit, price | Product, qty, unit, price |
| 4 | Requisition Form | Click "حفظ" | — |
| 5 | Requisitions list | Click "إرسال" | Submit |
| 6 | Requisitions list | Supervisor clicks "موافقة" | Approve |
| 7 | Requisitions list | Click "إنشاء أمر شراء" | — |
| 8 | Create PO dialog | Select supplier | Supplier |
| 9 | Create PO | Lines copied from requisition (manual confirm) | Confirm |
| 10 | Purchase Orders list | Click "موافقة" | Approve |
| 11 | Purchase Orders list | Click "إرسال" | Send to supplier |
| 12 | Purchase Orders | Supplier delivers goods | — |
| 13 | Procurement → Goods Receipts | Click create, link to PO | PO selection |
| 14 | Goods Receipt Form | Verify quantities per line | Quantities |
| 15 | Goods Receipt Form | Click "ترحيل" (post) | Post |
| 16 | Accounting → Supplier Invoices | Enter invoice, match to PO | Invoice number, amount |
| 17 | Accounting → Payments | Create payment | Payment |

**Total:** 17 steps, 7 manual entries, 3+ role handoffs

**Problems (evidence):**
- `src/modules/procurement/pages/RequisitionsPage.tsx:419-421` — status-gated actions require separate screens for each transition
- `src/modules/procurement/pages/PurchaseOrdersPage.tsx:701-720` — PO actions gated by status; each is a separate confirmation
- `src/modules/procurement/components/PurchaseOrderForm.tsx:108-147` — requisition prefill exists but still requires opening a new PO form
- `src/modules/accounting/pages/SupplierInvoicesPage.tsx` — invoice matching is manual

---

### After (Proposed State)

| Step | Screen | Action | Decision/Entry |
|------|--------|--------|----------------|
| 1 | Dashboard → "طلب شراء جديد" | Open requisition dialog | — |
| 2 | Requisition Form | Add lines (product, qty) | Product, qty |
| 3 | Requisition Form | Click "حفظ وإرسال" | — |
| 4 | Supervisor: Approvals inbox | Click "اعتماد" | Approve |
| 5 | Requisitions list | Click "إنشاء أمر شراء" (one action) | Select supplier |
| 6 | System | PO created, approved, sent automatically | Automatic |
| 7 | Warehouse: Goods Receipts | Click "استلام أمر buying" linked to PO | Confirm receipt |
| 8 | Goods Receipt Form | Lines prefilled from PO; adjust quantities | Quantities |
| 9 | Goods Receipt Form | Click "استلام وترحيل" | Post |
| 10 | Accounting | Invoice auto-matched to PO/GR; create payment | Payment |

**Total:** 10 steps, 4 manual entries (down from 7), 2 role handoffs (down from 3+)

**Improvements:**
- Combined "save + submit" requisition (eliminates separate submit step)
- Auto-create PO from approved requisition with supplier selection (eliminates separate PO form)
- Auto-approve and auto-send PO (eliminates 2 supervisor actions)
- One-click receipt from PO (eliminates PO selection step)
- Invoice auto-matched (eliminates manual matching)

**Business rules preserved:** Approval still required; supplier selection still manual; posting still requires accounting permissions; journal entries still posted on GR post.

---

## Workflow 3: Sales Order to Delivery

### Before (Current State)

**User:** Salesperson → Warehouse → Finance
**Goal:** Deliver 50 units to a customer

| Step | Screen | Action | Decision/Entry |
|------|--------|--------|----------------|
| 1 | Sales → Quotations | Convert approved quotation to SO | — |
| 2 | Sales Orders list | Click "تأكيد" (confirm) | Confirm |
| 3 | Sales Orders list | Click "إنشاء توصيل" | — |
| 4 | Delivery Dialog | Select warehouse | Warehouse |
| 5 | Delivery Dialog | Enter recipient | Recipient |
| 6 | Delivery Dialog | Enter quantities per line | Quantities |
| 7 | Delivery Dialog | If credit exceeded: blocked | — |
| 8 | Salesperson | Find approver for credit override | — |
| 9 | Approver | Enter override reason | Reason |
| 10 | Delivery Dialog | Click "إنشاء" | Create |
| 11 | Warehouse | Pick and pack | — |
| 12 | Delivery | Click "إكمال" (ship/complete) | — |
| 13 | Accounting | Customer invoice auto-created | — |
| 14 | Accounting | Record payment | Payment |

**Total:** 14 steps, 5 manual entries, credit override requires finding an approver

**Problems (evidence):**
- `src/modules/sales/pages/SalesOrdersPage.tsx:414-433` — `openCreateDelivery` pre-fills remaining quantities but user still opens separate dialog
- `src/modules/sales/pages/SalesOrdersPage.tsx:506-513` — credit override only available to `sales:approver`, discovered at delivery time
- `src/modules/sales/pages/DeliveriesPage.tsx` — delivery creation is a separate screen from SO

---

### After (Proposed State)

| Step | Screen | Action | Decision/Entry |
|------|--------|--------|----------------|
| 1 | Sales Orders list | Click "إنشاء توصيل" on approved SO | — |
| 2 | Delivery Dialog | Lines prefilled from SO; warehouse auto-suggested | Confirm quantities |
| 3 | Delivery Dialog | Enter recipient | Recipient |
| 4 | Delivery Dialog | Click "إنشاء توصيل" | Create |
| 5 | System | If credit exceeded: show warning with override request option | Warning + request |
| 6 | Salesperson | Enter override reason; request routed to approver's inbox | Reason |
| 7 | Approver: Approvals inbox | Click "اعتماد" on credit override | Approval |
| 8 | Warehouse | Click "إكمال توصيل" | Complete |

**Total:** 8 steps, 2 manual entries (down from 5), credit warning before entry

**Improvements:**
- Delivery created directly from SO list (no separate navigation)
- Lines prefilled from SO (eliminates quantity re-entry)
- Credit check before delivery entry, not after (prevents blocked submission)
- Override request routed to inbox (no need to find approver manually)

**Business rules preserved:** Credit limit still enforced; override still requires `sales:approve` + reason; delivery still requires warehouse and recipient.

---

## Workflow 4: Stock Adjustment

### Before (Current State)

**User:** Warehouse clerk (discovers discrepancy)
**Goal:** Correct stock count for 5 damaged units

| Step | Screen | Action | Decision/Entry |
|------|--------|--------|----------------|
| 1 | Inventory → Stock Levels | Notice discrepancy | — |
| 2 | Inventory → Stock Adjustments | Click "تعديل جديد" (if permissions allow) | — |
| 3 | Adjustment Form | Select product | Product |
| 4 | Adjustment Form | Select warehouse | Warehouse |
| 5 | Adjustment Form | Enter new quantity | Quantity |
| 6 | Adjustment Form | Select reason | Reason (DAMAGE/LOSS/etc.) |
| 7 | Adjustment Form | Enter notes | Notes |
| 8 | Adjustment Form | Click "حفظ وترحيل التسوية" | — |
| 9 | System | Button disabled if user lacks `accounting:write` or `accounting:post` | Blocked |
| 10 | Clerk | Find accountant to post | — |
| 11 | Accountant | Post the adjustment | Post |

**Total:** 11 steps, 4 manual entries, blocked by permission triad

**Problems (evidence):**
- `src/modules/inventory/pages/StockAdjustmentsPage.tsx:247-252` — requires ALL THREE: `inventory:write` + `accounting:write` + `accounting:post`
- `src/modules/inventory/pages/StockAdjustmentsPage.tsx:854-862` — save button labeled "حفظ وترحيل التسوية" (save and post adjustment), implying both actions in one click but gated by 3 permissions

---

### After (Proposed State)

| Step | Screen | Action | Decision/Entry |
|------|--------|--------|----------------|
| 1 | Inventory → Stock Levels | Click "تسوية" on the product row | — |
| 2 | Adjustment Dialog | Product and warehouse prefilled | Confirm |
| 3 | Adjustment Dialog | Enter new quantity | Quantity |
| 4 | Adjustment Dialog | Select reason | Reason |
| 5 | Adjustment Dialog | Click "حفظ" | Save |
| 6 | System | Posts adjustment journal automatically (single `inventory:adjust` permission) | Automatic post |

**Total:** 6 steps, 2 manual entries (down from 4), single permission, no role handoff

**Improvements:**
- Adjustment initiated from stock levels page (contextual action)
- Product/warehouse prefilled (eliminates 2 lookups)
- Single `inventory:adjust` permission replaces triad (no role handoff)
- Auto-post eliminates separate accounting step

**Business rules preserved:** Adjustment still creates journal entry; reason still required; audit trail still recorded; negative stock prevention still enforced.

---

## Workflow 5: NCR Creation from Goods Receipt

### Before (Current State)

**User:** Warehouse clerk / Quality inspector
**Goal:** Report defective goods received

| Step | Screen | Action | Decision/Entry |
|------|--------|--------|----------------|
| 1 | Procurement → Goods Receipts | Post GR for received goods | — |
| 2 | Quality → NCRs | Click "إنشاء تقرير عدم مطابقة" | — |
| 3 | NCR Form | Select source type (GR/PO/Production/Sales) | Source type |
| 4 | NCR Form | Select source document | Document selection |
| 5 | NCR Form | Enter product, quantity, defect description | Product, qty, description |
| 6 | NCR Form | Select severity | Severity |
| 7 | NCR Form | Click "إنشاء" | Create |
| 8 | Quality → NCRs | Investigate, disposition, close | Multiple steps |
| 9 | Warehouse | Defective goods may already be put away | — |

**Total:** 9 steps, 5 manual entries, quality issue discovered after put-away

**Problems (evidence):**
- `src/modules/quality/pages/NcrsPage.tsx:18-24` — NCR links to GR/PO/production/sales after the fact
- `src/modules/procurement/pages/GoodsReceiptsPage.tsx:61-77` — NCR status maps exist on GR page but NCR creation is not initiated from GR
- `src/modules/procurement/lib/dashboardAlerts.ts` — `findNcrBlockedGrs` detects blocked GRs but only as a dashboard alert, not prevention

---

### After (Proposed State)

| Step | Screen | Action | Decision/Entry |
|------|--------|--------|----------------|
| 1 | Procurement → Goods Receipts | Open GR detail | — |
| 2 | GR Detail | Click "إنشاء تقرير عدم مطابقة" on defective line | — |
| 3 | NCR Dialog | GR, product, quantity prefilled | Confirm/describe defect |
| 4 | NCR Dialog | Select severity | Severity |
| 5 | NCR Dialog | Click "إنشاء" | Create |
| 6 | System | Auto-blocks put-away for this line until NCR resolved | Automatic |

**Total:** 6 steps, 2 manual entries (down from 5), put-away blocked before defect enters stock

**Improvements:**
- NCR created from GR line (contextual, no source document lookup)
- GR/product/quantity prefilled (eliminates 3 lookups)
- Put-away blocked automatically (prevents defective stock entering inventory)

**Business rules preserved:** NCR still requires investigation/disposition/closure workflow; put-away block has override path for quality manager.

---

## Workflow Summary

| Workflow | Before Steps | Before Entries | After Steps | After Entries | Reduction |
|----------|-------------|----------------|-------------|---------------|-----------|
| Production Order | 16 | 5 | 11 | 3 | 31% steps, 40% entries |
| PO to GR | 17 | 7 | 10 | 4 | 41% steps, 43% entries |
| Sales to Delivery | 14 | 5 | 8 | 2 | 43% steps, 60% entries |
| Stock Adjustment | 11 | 4 | 6 | 2 | 45% steps, 50% entries |
| NCR from GR | 9 | 5 | 6 | 2 | 33% steps, 60% entries |

**Average: 39% fewer steps, 51% fewer manual entries**
