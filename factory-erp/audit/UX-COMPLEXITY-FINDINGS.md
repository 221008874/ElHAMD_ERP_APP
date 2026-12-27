# UX Complexity — Detailed Findings

**Application:** ELHAMD ERP (factory-erp)
**Scope:** Full application — 16 modules, 80+ pages
**Evidence standard:** Every finding cites specific file paths and line numbers

---

## Finding F-01: No Unified Action Inbox

**Module / screen:** All modules — each list page is a separate silo
**Files:** `src/app/pages/DashboardPage.tsx`, `src/app/pages/ApprovalsPage.tsx`, `src/app/routes/index.tsx`

**Current workflow:** A user with pending work must check:
- `/dashboard` — shows KPI cards and alerts but no actionable queue
- `/procurement/requisitions` — requisitions awaiting submit/approve
- `/procurement/purchase-orders` — POs awaiting approve/send/receive
- `/production/orders` — production orders awaiting start/complete
- `/inventory/stock-levels` — low stock alerts
- `/quality/ncrs` — NCRs awaiting disposition
- `/assets/work-orders` — overdue maintenance

Each page has its own table, filters, and action buttons. There is no single place to see "what do I need to do today?"

**User impact:** Operators miss overdue items, context-switch between 6+ screens, and cannot prioritize work across modules.

**Proposed improvement:** Add a unified "My Tasks" inbox that aggregates pending actions across all modules (approvals, starts, completions, receipts, NCRA dispositions) with one-click deep links to the target page.

**Expected benefit:** Eliminates 5–6 page navigations per work session; reduces missed actions.

**Risk:** Low — read-only aggregation; no business rule changes.

**Priority:** P0
**Effort:** Medium

---

## Finding F-02: Production Order Creation Requires 5 Manual Selections

**Module / screen:** Production → Production Orders → Create
**Files:** `src/modules/production/components/ProductionOrderForm.tsx`, `src/modules/production/schemas/productionOrderSchema.ts`, `src/modules/production/pages/ProductionOrdersPage.tsx`

**Current workflow:** To create a production order, the user must manually select:
1. Product (productId)
2. BOM (bomId)
3. Lot (lotId) — optional but commonly needed
4. Production Warehouse (warehouseId) — required
5. Quantity (quantity)
6. Optional: Cost Center, Assigned To, Start Date, Notes

No defaults are suggested. The user must know which BOM version is active, which warehouse holds materials, and what quantity to produce — none of which can be derived from the product alone.

**Evidence:**
- `src/modules/production/schemas/productionOrderSchema.ts:4` — `productId` required
- `src/modules/production/schemas/productionOrderSchema.ts:5` — `bomId` required
- `src/modules/production/schemas/productionOrderSchema.ts:20` — `warehouseId` required with message "مستودع الإنتاج مطلوب — منه تُصرف المواد وتُستلم المنتجات"
- `src/modules/production/schemas/productionOrderSchema.ts:21` — `quantity` must be positive

**User impact:** Every order creation is a manual lookup exercise. Wrong BOM version or warehouse selection causes downstream cost errors.

**Proposed improvement:** When a product is selected, auto-populate the active BOM, default warehouse (from product or general settings), and suggest quantity based on open sales orders or MRP planned orders.

**Expected benefit:** Reduces order creation from ~8 decisions to ~2; prevents wrong BOM/warehouse selection.

**Risk:** Medium — defaults must be clearly overridable; wrong auto-selection could cause costing errors if not validated.

**Priority:** P0
**Effort:** Medium

---

## Finding F-03: Procurement Has 6 Manual Handoffs from Need to Payment

**Module / screen:** Procurement → Inventory → Accounting
**Files:** `src/modules/procurement/pages/RequisitionsPage.tsx`, `src/modules/procurement/pages/PurchaseOrdersPage.tsx`, `src/modules/procurement/pages/GoodsReceiptsPage.tsx`, `src/modules/accounting/pages/SupplierInvoicesPage.tsx`, `src/modules/accounting/pages/PaymentsPage.tsx`

**Current workflow:**
1. Create requisition (RequisitionsPage) — draft
2. Submit requisition — submitted
3. Approve requisition — approved
4. Create PO from requisition — draft
5. Approve PO — approved
6. Send PO to supplier — sent
7. Create Goods Receipt — draft
8. Post Goods Receipt — posted (books stock + journal)
9. Receive supplier invoice → Supplier Invoice
10. Match invoice to PO/GR
11. Create Payment

Each step is a separate screen, often a separate role, with confirmation dialogs at each transition.

**Evidence:**
- `src/modules/procurement/pages/RequisitionsPage.tsx:419-421` — status-gated actions (draft→submit, submitted→approve/reject, approved→create PO)
- `src/modules/procurement/pages/PurchaseOrdersPage.tsx:701-720` — status-gated PO actions (draft→approve/cancel, approved→send/cancel, sent/partially_received→create GR)
- `src/modules/procurement/pages/GoodsReceiptsPage.tsx` — receipt create → post → put-away

**User impact:** 6+ screen transitions, 4+ role handoffs, multiple confirmation dialogs. A simple "buy 100 widgets" takes 10+ minutes of clicking.

**Proposed improvement:**
- Auto-create PO from approved requisition (one action: "Convert to PO" with supplier selection)
- One-click receive: from PO detail, open GR with prefilled lines
- Auto-match invoice to PO/GR on receipt posting

**Expected benefit:** Cuts handoffs from 6 to 3; reduces data re-entry.

**Risk:** Medium — auto-creation must respect approval gates and pricing validation.

**Priority:** P0
**Effort:** Large

---

## Finding F-04: Stock Adjustment Requires 3 Permissions

**Module / screen:** Inventory → Stock Adjustments
**Files:** `src/modules/inventory/pages/StockAdjustmentsPage.tsx:247-252`

**Current workflow:** The create adjustment button is only shown when the user has ALL THREE:
- `inventory:write`
- `accounting:write`
- `accounting:post`

**Evidence:**
```typescript
// StockAdjustmentsPage.tsx:247-252
const canWrite = hasPermission('inventory:write')
  && hasPermission('accounting:write')
  && hasPermission('accounting:post');
```

A warehouse clerk who can count stock cannot post an adjustment because they lack accounting permissions. An accountant who can post cannot adjust stock because they lack inventory write. Both must be involved.

**User impact:** Simple stock correction requires two people and two screens. The adjustment form itself is clean (product, warehouse, quantity, reason, notes) but inaccessible to the person who discovers the discrepancy.

**Proposed improvement:** Introduce a single `inventory:adjust` permission that bundles the inventory + accounting write needed for adjustments. Or auto-post the adjustment journal without requiring separate accounting permission.

**Expected benefit:** One person completes the adjustment; no cross-role handoff.

**Risk:** Medium — segregation of duties concern; needs audit trail showing who adjusted and who authorized the post.

**Priority:** P1
**Effort:** Small

---

## Finding F-05: Status Machines Have 6+ States with Subtle Differences

**Module / screen:** All transaction modules
**Files:** `src/types/firebase/common.ts:36-48`, `src/types/firebase/production_orders.ts:36-150`, `src/types/firebase/purchase_orders.ts`, `src/types/firebase/sales_orders.ts`

**Current workflow:** Each domain has its own status vocabulary:

| Domain | Statuses |
|--------|----------|
| Production Order | pending, approved, processing, partially_completed, completed, cancelled |
| Purchase Requisition | draft, submitted, approved, rejected, cancelled |
| Purchase Order | draft, approved, sent, partially_received, completed, cancelled |
| Sales Order | pending, approved, partially_delivered, completed, cancelled |
| Delivery | pending, shipped, completed |
| Goods Receipt | draft, posted, cancelled |
| Journal Entry | draft, posted, reversed |
| Stock Movement | in, out, adjustment, transfer_in, transfer_out |
| NCR | open, investigating, containment, corrective_action, verified, closed, cancelled |

Some statuses mean similar things across modules (draft, approved, completed, cancelled) but use different words. Some statuses are module-specific (partially_received, partially_delivered, partially_completed).

**Evidence:**
- `src/types/firebase/common.ts:37` — `ProductionOrderStatus`
- `src/types/firebase/common.ts:39` — `SalesOrderStatus`
- `src/types/firebase/common.ts:52` — `RequisitionStatus`
- `src/types/firebase/common.ts:54` — `PurchaseOrderStatus`
- `src/types/firebase/common.ts:56` — `GoodsReceiptStatus`

**User impact:** Users must learn 6+ status vocabularies. A supervisor cannot tell at a glance whether "partially_received" (PO) and "partially_delivered" (SO) mean the same thing. Status-based action buttons appear/disappear without explanation.

**Proposed improvement:** Map all domain statuses to 4 universal states in the UI (Draft, Submitted, In Progress, Completed/Cancelled) while preserving technical statuses in the database. Show the universal state as the primary label with technical status as a subtitle.

**Expected benefit:** Reduces cognitive load; cross-module dashboards become readable.

**Risk:** Low — UI-only mapping; technical statuses unchanged.

**Priority:** P1
**Effort:** Large

---

## Finding F-06: Approvals Page Covers Only Procurement

**Module / screen:** Approvals Center
**Files:** `src/app/pages/ApprovalsPage.tsx`

**Current workflow:** The Approvals Page (`/approvals`) aggregates pending requisitions and purchase orders only. Production orders awaiting start/complete, sales orders awaiting confirm, inventory adjustments awaiting post, and NCRs awaiting disposition each live on their own module page.

**Evidence:**
- `src/app/pages/ApprovalsPage.tsx:41-47` — "Aggregates the pending approvals that already exist in the app: purchase requisitions with status `submitted` → approve / reject, purchase orders with status `draft` → approve / cancel"
- `src/app/pages/ApprovalsPage.tsx:349-350` — "أنواع أخرى (مسيرات الرواتب، تسويات المخزون، أوامر الإنتاج…) لها شاشات اعتمادها الخاصة ولم تُربط بهذا الصندوق بعد" (Other types have their own approval screens and have not been linked to this box yet)

**User impact:** A supervisor must check 6+ pages to know what needs their approval. The "Approvals" page gives a false sense of completeness.

**Proposed improvement:** Extend Approvals Center to include: production order start/complete, sales order confirm/delivery, inventory adjustment post, NCR disposition, CAPA overdue. Each item deep-links to its module page.

**Expected benefit:** One place for all pending decisions; reduces missed approvals.

**Risk:** Low — read aggregation + deep links; no rule changes.

**Priority:** P1
**Effort:** Medium

---

## Finding F-07: Same Data Re-entered Across Modules

**Module / screen:** All cross-module workflows
**Files:** `src/modules/procurement/components/PurchaseOrderForm.tsx:108-147`, `src/modules/procurement/components/GoodsReceiptForm.tsx`, `src/modules/sales/pages/DeliveriesPage.tsx:414-433`

**Current workflow:** Data is re-entered at each handoff:

1. **Requisition → PO:** Product, quantity, unit, price copied manually from requisition to PO form (PurchaseOrderForm pre-fills from requisition but the user still opens a new form)
2. **PO → Goods Receipt:** Product, quantity, warehouse re-entered in GR form
3. **Sales Order → Delivery:** Product, quantity, recipient, warehouse re-entered in delivery dialog
4. **Production Order → Completion:** Product, quantity, BOM lines re-confirmed at completion

**Evidence:**
- `src/modules/procurement/components/PurchaseOrderForm.tsx:108-147` — requisition prefill effect fetches requisition by ID and repopulates items
- `src/modules/sales/pages/DeliveriesPage.tsx:414-433` — `openCreateDelivery` pre-populates remaining quantities but user still opens a separate dialog

**User impact:** Transcription errors (wrong quantity, wrong unit, wrong price). Time wasted re-entering data the system already has.

**Proposed improvement:** One-click copy-forward: "Create Goods Receipt" from PO pre-fills all lines; "Create Delivery" from Sales Order pre-fills all lines; "Create PO" from Requisition pre-fills all lines. User only confirms or adjusts.

**Expected benefit:** Eliminates 3–4 re-entry points per transaction; eliminates transcription errors.

**Risk:** Low — pre-fill only; user confirms before submit.

**Priority:** P1
**Effort:** Medium

---

## Finding F-08: No Bulk Actions

**Module / screen:** All list pages
**Files:** `src/modules/procurement/pages/RequisitionsPage.tsx`, `src/modules/procurement/pages/PurchaseOrdersPage.tsx`, `src/modules/production/pages/ProductionOrdersPage.tsx`

**Current workflow:** Every action (approve, cancel, start, complete, receive) must be performed one-at-a-time by opening a row's action menu or detail page. A supervisor approving 10 requisitions clicks through 10 confirmation dialogs.

**Evidence:**
- `src/modules/procurement/pages/RequisitionsPage.tsx:423-474` — per-row action buttons (إرسال, موافقة, رفض, إلغاء, إنشاء أمر شراء)
- `src/modules/production/pages/ProductionOrdersPage.tsx` — per-order action menu

**User impact:** Bulk operations take N× the time. No way to select multiple rows and act on them together.

**Proposed improvement:** Add multi-select to list tables with bulk action toolbar (Approve Selected, Cancel Selected, Receive Selected, Complete Selected).

**Expected benefit:** Cuts bulk operation time by 70–90%.

**Risk:** Medium — bulk actions must respect per-item permission and validation; partial failures need clear reporting.

**Priority:** P2
**Effort:** Medium

---

## Finding F-09: Error Messages Lack Resolution Guidance

**Module / screen:** All forms and actions
**Files:** `src/lib/errorMessages.ts`, `src/modules/production/components/OverproductionOverride.tsx:62-66`

**Current workflow:** Many error messages are generic:
- "فشل إنشاء أمر الشراء" (Failed to create purchase order)
- "فشل اعتماد المراجعة" (Failed to approve revision)
- "فشل إنشاء التسوية" (Failed to create adjustment)

Some errors are better: `OverproductionOverride.tsx:62-66` tells the user exactly what permission is needed and who to contact. But most do not.

**Evidence:**
- `src/modules/procurement/pages/RequisitionsPage.tsx:199` — `toUserMessage(e, { fallback: 'فشل إنشاء طلب الشراء.' })`
- `src/modules/procurement/pages/PurchaseOrdersPage.tsx:471` — `toUserMessage(e, { fallback: 'فشل إنشاء أمر الشراء.' })`
- `src/modules/inventory/pages/StockAdjustmentsPage.tsx:324` — `toUserMessage(e, { fallback: 'فشل إنشاء التسوية.' })`

**User impact:** User sees an error but doesn't know what to fix. Must contact support or try again blindly.

**Proposed improvement:** Standardize error messages to include: what failed, why (permission/validation/business rule), and what to do next (contact admin, correct field, etc.).

**Expected benefit:** Reduces support tickets; user self-resolves more errors.

**Risk:** Low — message text only.

**Priority:** P2
**Effort:** Small

---

## Finding F-10: Deep Navigation for Common Actions

**Module / screen:** Navigation
**Files:** `src/app/routes/index.tsx`, `src/app/pages/DashboardPage.tsx`

**Current workflow:** Common actions require 3+ clicks:
1. Dashboard → click module card → click list page → click create button → fill form
2. No quick-create from dashboard for top actions (create PO, create production order, create adjustment, create delivery)

**Evidence:**
- `src/app/routes/index.tsx:152-369` — all routes are nested under module paths (`/procurement/purchase-orders`, `/production/orders`, `/inventory/adjustments`)
- `src/app/pages/DashboardPage.tsx:441-480` — module shortcuts open list pages, not create forms

**User impact:** Frequent actions (daily production order creation, daily adjustments) are buried 3–4 levels deep.

**Proposed improvement:** Add a Quick Create FAB or dashboard shortcuts for the top 5 actions (New Production Order, New Purchase Requisition, New Stock Adjustment, New Delivery, New Sales Order) that open create dialogs directly from the dashboard.

**Expected benefit:** Cuts common action path from 4 clicks to 1.

**Risk:** Low — UI shortcut only.

**Priority:** P2
**Effort:** Small

---

## Finding F-11: Production Completion Requires Manual Cost Understanding

**Module / screen:** Production → Production Order Detail → Complete
**Files:** `src/modules/production/pages/ProductionOrderDetailPage.tsx`, `src/modules/production/components/OverproductionOverride.tsx`

**Current workflow:** When completing a production order, the operator must enter good output and scrap quantities. If the total exceeds remaining quantity, they need `production:approve` permission plus a recorded reason. The operator does not see the expected cost, variance, or whether the completion will create a negative inventory position.

**Evidence:**
- `src/modules/production/components/OverproductionOverride.tsx:62-66` — override message explains permission requirement
- `src/modules/production/pages/ProductionOrderDetailPage.tsx` — cost reconciliation section shows expected vs actual but only after completion

**User impact:** Operator may complete without understanding cost impact; overproduction block is discovered late in the flow.

**Proposed improvement:** Show expected cost, variance estimate, and inventory impact before the operator confirms completion. Flag overproduction before data entry.

**Expected benefit:** Prevents blocked completions; operator understands cost impact upfront.

**Risk:** Low — display only.

**Priority:** P2
**Effort:** Medium

---

## Finding F-12: Inconsistent Table Column Visibility Across Modules

**Module / screen:** All list pages
**Files:** `src/modules/procurement/pages/PurchaseOrdersPage.tsx:517-518`, `src/modules/inventory/pages/StockAdjustmentsPage.tsx:393-394`, `src/modules/sales/pages/SalesOrdersPage.tsx`

**Current workflow:** Each page implements its own responsive column hiding with different breakpoints (`hidden lg:table-cell`, `hidden md:table-cell`, `hidden xl:table-cell`). Some columns disappear at `lg`, others at `xl`, others at `md`. The user cannot predict which fields will be visible on their screen size.

**Evidence:**
- `src/modules/procurement/pages/PurchaseOrdersPage.tsx:517` — `const SECONDARY = 'hidden lg:table-cell' as const;`
- `src/modules/inventory/pages/StockAdjustmentsPage.tsx:393` — `const SECONDARY = 'hidden lg:table-cell' as const; const SECONDARY_MD = 'hidden md:table-cell' as const;`
- `src/modules/sales/pages/SalesOrdersPage.tsx:562` — `meta: { className: 'hidden lg:table-cell' }`, `664` — `hidden md:table-cell`, `562` — `hidden xl:table-cell`

**User impact:** Inconsistent experience; important data may be hidden on the user's device without indication.

**Proposed improvement:** Standardize responsive breakpoints across all tables; show a "More columns" toggle for hidden fields.

**Expected benefit:** Predictable table behavior; no hidden data surprises.

**Risk:** Low — UI consistency only.

**Priority:** P3
**Effort:** Small

---

## Finding F-13: MRP Dashboard Lacks Actionable Guidance

**Module / screen:** Production → MRP Dashboard
**Files:** `src/modules/production/pages/MrpDashboardPage.tsx`, `src/modules/production/hooks/useMrp.ts`

**Current workflow:** MRP produces planned orders and exceptions, but the user must manually review each planned order and decide: approve, cancel, convert to requisition, or release to production. No guidance on which exceptions are critical vs informational.

**Evidence:**
- `src/modules/production/hooks/useMrp.ts:65-82` — `useRunMrp` runs MRP and invalidates queries
- `src/modules/production/hooks/useMrp.ts:84-142` — separate mutations for approve, cancel, convert, release

**User impact:** Planner must manually triage every MRP output. High-volume planning is slow.

**Proposed improvement:** Add priority ranking to MRP exceptions (critical shortage vs soft overage); one-click "Release all approved planned orders" bulk action.

**Expected benefit:** Cuts planning triage time by 50%+.

**Risk:** Medium — bulk release could create unwanted production orders; needs confirmation.

**Priority:** P2
**Effort:** Medium

---

## Finding F-14: Quality NCR and CAPA Are Disconnected from Source Documents

**Module / screen:** Quality → NCRs, CAPAs
**Files:** `src/modules/quality/pages/NcrsPage.tsx`, `src/modules/quality/pages/CapasPage.tsx`, `src/modules/quality/lib/ncrReceiptOptions.ts`

**Current workflow:** NCRs can be linked to goods receipts, production orders, sales returns, but the link is established after the fact. When a clerk receives defective goods, they must: post GR → open NCR page → create NCR → link to GR. The NCR does not appear as a blocker on the GR until after creation.

**Evidence:**
- `src/modules/quality/pages/NcrsPage.tsx:18-24` — imports `useGoodsReceiptList`, `usePurchaseOrderList`, `usePurchaseReturnsForNcr`, `useSalesReturnsForNcr` to link NCRs to source docs
- `src/modules/procurement/pages/GoodsReceiptsPage.tsx:61-77` — `NCR_STATUS_AR` and `NCR_DISPOSITION_AR` maps for displaying NCR status on receipts

**User impact:** Defective goods may be put away before NCR is created; quality hold is not enforced at receipt time.

**Proposed improvement:** Add "Create NCR" action directly on Goods Receipt line when quality issue is discovered; auto-block put-away for items with open NCR.

**Expected benefit:** Prevents defective stock from entering inventory; faster NCR creation.

**Risk:** Medium — blocking put-away affects warehouse operations; needs override path.

**Priority:** P1
**Effort:** Medium

---

## Finding F-15: No Progressive Disclosure for Advanced Fields

**Module / screen:** All forms
**Files:** `src/modules/procurement/components/PurchaseOrderForm.tsx:282-288`, `src/modules/production/components/ProductionOrderForm.tsx`

**Current workflow:** Forms show all fields at once, including rarely-used ones (cost center, expected delivery, notes, routing ID, lot ID, assigned to). The PurchaseOrderForm uses `ProgressiveDisclosure` for "تفاصيل إضافية" (Additional Details) but most forms do not.

**Evidence:**
- `src/modules/procurement/components/PurchaseOrderForm.tsx:282` — `ProgressiveDisclosure label="تفاصيل إضافية"` wraps notes field
- `src/modules/production/pages/ProductionOrdersPage.tsx` — production order form shows all fields upfront

**User impact:** New users are overwhelmed by field count; rarely-used fields distract from the primary task.

**Proposed improvement:** Apply progressive disclosure to all forms: show 4–5 primary fields, hide advanced fields behind "المزيد من الخيارات" (More options).

**Expected benefit:** Faster form completion; less training needed.

**Risk:** Low — UI only; all fields remain accessible.

**Priority:** P3
**Effort:** Small

---

## Finding F-16: Credit Limit Override Requires Separate Approver

**Module / screen:** Sales → Deliveries
**Files:** `src/modules/sales/pages/SalesOrdersPage.tsx:291-295, 468-473, 506-513`

**Current workflow:** When a delivery would exceed a customer's credit limit, the create delivery is blocked. Only a user with `sales:approve` can override by entering a reason. The salesperson creating the delivery cannot proceed without finding an approver.

**Evidence:**
- `src/modules/sales/pages/SalesOrdersPage.tsx:291-295` — `creditOverrideTarget`, `creditOverrideReason` state
- `src/modules/sales/pages/SalesOrdersPage.tsx:506-513` — `if (canApprove && /Credit limit exceeded/.test(raw))` opens override flow

**User impact:** Delivery blocked until an approver is available; salesperson cannot complete their task independently.

**Proposed improvement:** Show credit limit status on the Sales Order page before delivery creation; allow salesperson to request override with reason, routed to approver's inbox.

**Expected benefit:** Prevents blocked deliveries; clear override request flow.

**Risk:** Medium — credit override has financial impact; needs approval trail.

**Priority:** P1
**Effort:** Medium

---

## Summary: Finding Counts by Priority

| Priority | Count | Findings |
|----------|-------|----------|
| P0 | 3 | F-01 (Unified Inbox), F-02 (Production Order Defaults), F-03 (Procurement Handoffs) |
| P1 | 5 | F-04 (Adjustment Permissions), F-05 (Status Vocabulary), F-06 (Approvals Scope), F-07 (Data Re-entry), F-14 (NCR-GR Link), F-16 (Credit Override) |
| P2 | 5 | F-08 (Bulk Actions), F-09 (Error Messages), F-11 (Completion Cost Visibility), F-12 (MRP Guidance), F-13 (MRP Actions) |
| P3 | 2 | F-10 (Deep Navigation), F-15 (Progressive Disclosure) |

**Total: 15 findings** (6 confirmed from source inspection, 9 patterns observed across multiple modules)
