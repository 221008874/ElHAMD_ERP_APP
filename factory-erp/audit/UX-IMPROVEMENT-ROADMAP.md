# UX Improvement Roadmap

**Application:** ELHAMD ERP (factory-erp)
**Basis:** Findings in `audit/UX-COMPLEXITY-FINDINGS.md`
**Approach:** Quick wins first, then workflow improvements, then structural changes. Never compromise accounting integrity, inventory consistency, or permission model.

---

## Phase 1: Quick Wins (Weeks 1–4)

Low effort, immediate user benefit, zero business rule changes.

### QW-1: Add Quick Create shortcuts to Dashboard
**Finding:** F-10 (Deep Navigation), F-02 (Production Order Defaults — partial)
**Files affected:** `src/app/pages/DashboardPage.tsx`
**Change:** Add 5 quick-create buttons on the dashboard for the most common actions:
- أمر إنتاج جديد (New Production Order)
- طلب شراء جديد (New Purchase Requisition)
- تعديل مخزني جديد (New Stock Adjustment)
- إنشاء توصيل (New Delivery)
- أمر بيع جديد (New Sales Order)

Each opens a create dialog directly from `/dashboard`, eliminating 3–4 navigations.

**Acceptance criteria:**
- [] 5 quick-create buttons visible on dashboard for users with relevant permissions
- [ ] Each button opens the corresponding create dialog (not the list page)
- [ ] Buttons respect module permissions (hidden if user lacks write access)
- [ ] No code changes to existing pages; only dashboard additions

**Benefit:** Cuts common action path from 4 clicks to 1.
**Effort:** Small | **Risk:** Low | **Priority:** P2

---

### QW-2: Standardize Error Messages with Resolution Guidance
**Finding:** F-09 (Error Messages Lack Resolution Guidance)
**Files affected:** `src/lib/errorMessages.ts`, all page catch blocks
**Change:** Replace generic fallbacks (`فشل إنشاء أمر الشراء`) with messages that state:
- What failed
- Why (permission/validation/business rule)
- What to do next (contact admin, correct field, etc.)

**Acceptance criteria:**
- [ ] All `toUserMessage` fallbacks include resolution guidance
- [ ] Permission errors name the missing permission and suggest contacting the system manager
- [ ] Validation errors name the specific field
- [ ] Business rule errors explain the rule and how to satisfy it

**Benefit:** Reduces support tickets; users self-resolve more errors.
**Effort:** Small | **Risk:** Low | **Priority:** P2

---

### QW-3: Add Bulk Action Toolbar to List Tables
**Finding:** F-08 (No Bulk Actions)
**Files affected:** `src/components/data-table/`, individual list pages
**Change:** Add multi-select row checkboxes and a bulk action toolbar (Approve Selected, Cancel Selected, Receive Selected, Complete Selected) to the highest-volume list pages:
- `/procurement/requisitions`
- `/procurement/purchase-orders`
- `/production/orders`
- `/inventory/stock-levels`

**Acceptance criteria:**
- [ ] Multi-select available on target list pages
- [ ] Bulk actions respect per-item permissions (skip items user cannot act on)
- [ ] Bulk action results show per-item success/failure
- [ ] No bulk action bypasses validation or approval gates

**Benefit:** Cuts bulk operation time by 70–90%.
**Effort:** Medium | **Risk:** Medium | **Priority:** P2

---

## Phase 2: Workflow Improvements (Weeks 5–12)

Medium effort, significant step reduction, requires cross-module coordination.

### WI-1: Unified Approvals Inbox
**Finding:** F-06 (Approvals Page Covers Only Procurement), F-01 (No Unified Inbox)
**Files affected:** `src/app/pages/ApprovalsPage.tsx`
**Change:** Extend `/approvals` to aggregate pending actions from all modules:
- Production orders awaiting start/complete
- Sales orders awaiting confirm/delivery
- Inventory adjustments awaiting post
- NCRs awaiting disposition
- Credit limit override requests
- Purchase requisitions/POs (existing)

Each item deep-links to its module page with pre-filled context.

**Acceptance criteria:**
- [ ] Approvals page shows items from all modules user has permission to act on
- [ ] Each item shows: document type, number, requested action, age, source module
- [ ] Clicking an item deep-links to the target page with the document pre-selected
- [ ] Existing procurement approvals continue to work unchanged
- [ ] Permission gates preserved per module

**Benefit:** One place for all pending decisions; eliminates 6-page context switching.
**Effort:** Medium | **Risk:** Low | **Priority:** P1

---

### WI-2: Production Order Smart Defaults
**Finding:** F-02 (Production Order Creation Requires 5 Manual Selections)
**Files affected:** `src/modules/production/components/ProductionOrderForm.tsx`, `src/modules/production/schemas/productionOrderSchema.ts`
**Change:** When a product is selected in the production order form:
- Auto-suggest the active BOM for that product
- Auto-suggest the default warehouse (from general settings or product)
- Auto-suggest quantity from open MRP planned orders or sales orders for that product
- Show BOM version and total cost as read-only info

**Acceptance criteria:**
- [ ] BOM auto-selected when product chosen (if exactly one active BOM exists)
- [ ] Warehouse auto-selected from default settings
- [ ] All defaults clearly overridable by the user
- [ ] If multiple active BOMs exist, user must choose (no silent wrong choice)

**Benefit:** Reduces order creation from ~8 decisions to ~3; prevents wrong BOM/warehouse.
**Effort:** Medium | **Risk:** Medium | **Priority:** P0

---

### WI-3: One-Click PO from Approved Requisition
**Finding:** F-03 (Procurement Has 6 Manual Handoffs)
**Files affected:** `src/modules/procurement/pages/RequisitionsPage.tsx`, `src/modules/procurement/components/PurchaseOrderForm.tsx`
**Change:** Add "إنشاء أمر شراء" action on approved requisitions that:
- Creates a PO prefilled with requisition lines
- Prompts for supplier selection
- Submits PO for approval automatically (or routes to approver's inbox)

**Acceptance criteria:**
- [ ] One action converts approved requisition to PO
- [ ] Supplier selection required before PO creation
- [ ] PO lines match requisition lines exactly (product, qty, unit)
- [ ] PO follows normal approval workflow after creation

**Benefit:** Eliminates 2 manual handoffs; cuts data re-entry.
**Effort:** Medium | **Risk:** Medium | **Priority:** P0

---

### WI-4: Stock Adjustment Single Permission
**Finding:** F-04 (Stock Adjustment Requires 3 Permissions)
**Files affected:** `src/modules/inventory/pages/StockAdjustmentsPage.tsx`, authorization layer
**Change:** Introduce a single `inventory:adjust` permission that bundles inventory write + accounting write + accounting post for adjustments only. The adjustment form posts its journal entry automatically on save.

**Acceptance criteria:**
- [ ] Users with `inventory:adjust` can create and post stock adjustments
- [ ] Users without `inventory:adjust` cannot create adjustments (even if they have inventory:write)
- [ ] Each adjustment creates an audit trail entry (who, what, when, reason)
- [ ] Negative stock prevention still enforced
- [ ] Segregation of duties documented: adjustment permission can be granted independently

**Benefit:** One person completes adjustments; no cross-role handoff.
**Effort:** Small | **Risk:** Medium | **Priority:** P1

---

### WI-5: Contextual NCR from Goods Receipt
**Finding:** F-14 (NCR and CAPA Disconnected from Source Documents)
**Files affected:** `src/modules/procurement/pages/GoodsReceiptsPage.tsx`, `src/modules/quality/pages/NcrsPage.tsx`
**Change:** Add "إنشاء تقرير عدم مطابقة" action directly on Goods Receipt lines. When a clerk finds defective goods:
- Opens NCR dialog prefilled with GR, product, quantity
- Auto-blocks put-away for that line until NCR resolved
- Quality manager can override the block

**Acceptance criteria:**
- [ ] NCR creation available from GR line detail
- [ ] GR, product, quantity prefilled in NCR form
- [ ] Put-away blocked for lines with open NCR
- [ ] Override path for quality manager (with reason)
- [ ] NCR follows normal investigation/disposition/closure workflow

**Benefit:** Prevents defective stock entering inventory; faster NCR creation.
**Effort:** Medium | **Risk:** Medium | **Priority:** P1

---

### WI-6: Credit Limit Warning Before Delivery Entry
**Finding:** F-16 (Credit Limit Override Requires Separate Approver)
**Files affected:** `src/modules/sales/pages/SalesOrdersPage.tsx`, `src/modules/sales/pages/DeliveriesPage.tsx`
**Change:** Show credit limit status on the Sales Order page before delivery creation. If delivery would exceed limit:
- Show warning with over-limit amount
- Offer "طلب تجاوز الحد" (override request) with reason field
- Request routed to approver's inbox (not requires finding approver manually)

**Acceptance criteria:**
- [ ] Credit limit shown on sales order page
- [ ] Warning displayed before delivery quantities are entered
- [ ] Override request includes reason and routes to `sales:approver` inbox
- [ ] Delivery proceeds only after override approval

**Benefit:** Prevents blocked deliveries; clear override flow.
**Effort:** Medium | **Risk:** Medium | **Priority:** P1

---

## Phase 3: Structural Improvements (Months 4–6)

Large effort, architectural changes, highest long-term benefit.

### SI-1: Universal Status Vocabulary
**Finding:** F-05 (Status Machines Have 6+ States)
**Files affected:** `src/types/firebase/common.ts`, all status label mappings, all list pages
**Change:** Map all domain statuses to 4 universal states in the UI:
- Draft (مسودة)
- Submitted (مُرسَل/قيد الانتظار)
- In Progress (قيد التنفيذ/معالجة)
- Completed/Cancelled (مكتمل/ملغي)

Technical statuses preserved in database; universal state shown as primary label with technical status as subtitle.

**Acceptance criteria:**
- [ ] All list pages show universal state as primary label
- [ ] Technical status shown as subtitle (e.g., "(partially_received)")
- [ ] Status-based action buttons use universal state
- [ ] Cross-module dashboards readable without learning 6 vocabularies
- [ ] No database changes; UI mapping only

**Benefit:** Reduces cognitive load; cross-module views become readable.
**Effort:** Large | **Risk:** Low | **Priority:** P1

---

### SI-2: Copy-Forward Between Modules
**Finding:** F-07 (Same Data Re-entered Across Modules)
**Files affected:** All cross-module form components
**Change:** Add one-click copy-forward actions:
- PO from Requisition (prefill lines)
- Goods Receipt from PO (prefill lines)
- Delivery from Sales Order (prefill lines)
- Production completion from order (prefill BOM lines)

**Acceptance criteria:**
- [ ] Each copy-forward pre-fills all line items from source document
- [ ] User confirms or adjusts before submitting
- [ ] Source document link preserved for traceability
- [ ] No data is copied without user confirmation

**Benefit:** Eliminates 3–4 re-entry points per transaction.
**Effort:** Large | **Risk:** Low | **Priority:** P1

---

### SI-3: MRP Exception Prioritization and Bulk Release
**Finding:** F-13 (MRP Dashboard Lacks Actionable Guidance)
**Files affected:** `src/modules/production/pages/MrpDashboardPage.tsx`, `src/modules/production/hooks/useMrp.ts`
**Change:** Add priority ranking to MRP exceptions (critical shortage vs soft overage) and bulk release action for approved planned orders.

**Acceptance criteria:**
- [ ] MRP exceptions ranked by priority (critical/high/medium/low)
- [ ] Bulk release: "الإفراج عن جميع الأوامر المعتمدة" with confirmation
- [ ] Bulk release respects per-order validation
- [ ] Failed items in bulk release reported individually

**Benefit:** Cuts planning triage time by 50%+.
**Effort:** Large | **Risk:** Medium | **Priority:** P2

---

### SI-4: Progressive Disclosure on All Forms
**Finding:** F-15 (No Progressive Disclosure for Advanced Fields)
**Files affected:** All form components
**Change:** Apply progressive disclosure to all transaction forms: show 4–5 primary fields, hide advanced fields behind "المزيد من الخيارات" (More options).

**Acceptance criteria:**
- [ ] All create forms show ≤5 primary fields by default
- [ ] Advanced fields accessible via "المزيد من الخيارات" toggle
- [ ] No field removed; all remain available
- [ ] Form state preserved when toggling disclosure

**Benefit:** Faster form completion; less training needed.
**Effort:** Small | **Risk:** Low | **Priority:** P3

---

## Implementation Sequence

| Phase | Item | Finding | Effort | Risk | Priority | Weeks |
|-------|------|---------|--------|------|----------|-------|
| 1 | QW-1 Dashboard quick creates | F-10 | Small | Low | P2 | 1–2 |
| 1 | QW-2 Error message guidance | F-09 | Small | Low | P2 | 2–3 |
| 1 | QW-3 Bulk action toolbar | F-08 | Medium | Medium | P2 | 3–4 |
| 2 | WI-1 Unified approvals inbox | F-06, F-01 | Medium | Low | P1 | 5–7 |
| 2 | WI-2 Production order defaults | F-02 | Medium | Medium | P0 | 5–7 |
| 2 | WI-3 One-click PO from requisition | F-03 | Medium | Medium | P0 | 7–9 |
| 2 | WI-4 Stock adjustment single permission | F-04 | Small | Medium | P1 | 8–10 |
| 2 | WI-5 Contextual NCR from GR | F-14 | Medium | Medium | P1 | 9–11 |
| 2 | WI-6 Credit limit warning | F-16 | Medium | Medium | P1 | 10–12 |
| 3 | SI-1 Universal status vocabulary | F-05 | Large | Low | P1 | 13–18 |
| 3 | SI-2 Copy-forward between modules | F-07 | Large | Low | P1 | 16–20 |
| 3 | SI-3 MRP prioritization + bulk release | F-13 | Large | Medium | P2 | 18–22 |
| 3 | SI-4 Progressive disclosure | F-15 | Small | Low | P3 | 20–24 |

**Total estimated effort:** 24 weeks (6 months)

---

## Acceptance Criteria for High-Priority Improvements

### P0 Items (must deliver)

**WI-2: Production Order Smart Defaults**
- [ ] User can create a production order with only: product, quantity (BOM and warehouse auto-suggested)
- [ ] Auto-suggested BOM is the active version for the selected product
- [ ] Auto-suggested warehouse comes from general settings default
- [ ] All defaults clearly labeled as "مقترح" (suggested) and overridable
- [ ] Wrong BOM/warehouse selection still caught by existing validation

**WI-3: One-Click PO from Approved Requisition**
- [ ] Approved requisition row shows "إنشاء أمر شراء" action
- [ ] Action opens dialog with prefilled lines and supplier selector
- [ ] PO created follows normal approval workflow
- [ ] PO lines match requisition lines exactly

---

## Do Not Change (Protected for Business Correctness)

These items were considered and explicitly rejected as simplification candidates:

| Item | Reason |
|------|--------|
| Remove approval gates | Segregation of duties; financial control |
| Remove BOM snapshot freeze | Historical cost integrity |
| Allow self-approval | Segregation of duties |
| Remove overproduction override permission | Audit trail for exceptions |
| Allow editing completed orders | Immutability; use reverse transactions |
| Remove fiscal period locks | Accounting period integrity |
| Remove accounting:post requirement for adjustments | Journal entry authorization |
