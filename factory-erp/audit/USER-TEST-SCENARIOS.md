# User Test Scenarios — UX Complexity Validation

**Application:** ELHAMD ERP (factory-erp)
**Purpose:** Validate that simplification opportunities reduce user effort, confusion, and errors
**Target users:** Non-technical employees (operators, clerks, supervisors)
**Language:** Arabic (ar-EG)

---

## How to Use These Scenarios

Each scenario has:
- **Role** — the user persona
- **Goal** — what they want to accomplish
- **Before** — current steps (baseline to measure)
- **After** — target steps after improvement (success criteria)
- **Measure** — time, clicks, errors to track
- **Pass/fail criteria** — what constitutes success

Run each scenario with 5+ users. Record time-to-complete, click count, errors, and user confidence (1–5 scale).

---

## Scenario 1: Create a Production Order

**Role:** Production operator
**Goal:** Create a production order for 500 units of product "Chocolate Bar 50g"

### Before (Current State)
1. Navigate to Production → Production Orders
2. Click "أمر إنتاج جديد"
3. Select product from dropdown
4. Select BOM from dropdown (must know which version is active)
5. Select warehouse from dropdown (required)
6. Enter quantity: 500
7. Optional: cost center, assignee, start date, notes
8. Click "إنشاء"
9. Wait for supervisor to approve (separate screen/action)
10. Supervisor: navigate to Production Orders → click "اعتماد"

**Measure:** Time, clicks, number of lookups, errors (wrong BOM, wrong warehouse)

### After (Target)
1. Dashboard → click "أمر إنتاج جديد" quick create
2. Select product (BOM and warehouse auto-suggested)
3. Enter quantity: 500
4. Click "إنشاء واعتماد"
5. Supervisor: Approvals inbox → click "اعتماد"

**Measure:** Time, clicks, number of lookups, errors

**Pass criteria:**
- [ ] Time reduced by ≥30%
- [ ] Clicks reduced by ≥30%
- [ ] Zero wrong-BOM or wrong-warehouse errors
- [ ] User confidence ≥4/5

---

## Scenario 2: Receive Goods into Stock

**Role:** Warehouse clerk
**Goal:** Receive 100 units from purchase order PO-2026-001

### Before (Current State)
1. Navigate to Procurement → Purchase Orders
2. Find PO-2026-001 in table
3. Click row actions → "إنشاء استلام"
4. Navigate to Procurement → Goods Receipts
5. Select PO from dropdown
6. Verify/enter quantities per line
7. Click "ترحيل" (post)
8. Wait for put-away confirmation

**Measure:** Time, clicks, navigation count, errors

### After (Target)
1. Procurement → Purchase Orders → find PO-2026-001
2. Click "استلام" (one-click receive from PO row)
3. Verify quantities (prefilled from PO)
4. Click "استلام وترحيل"

**Pass criteria:**
- [ ] Time reduced by ≥40%
- [ ] Clicks reduced by ≥40%
- [ ] Zero quantity transcription errors
- [ ] User confidence ≥4/5

---

## Scenario 3: Create a Delivery for a Sales Order

**Role:** Salesperson
**Goal:** Deliver 30 units to customer "ABC Trading" against sales order SO-2026-050

### Before (Current State)
1. Navigate to Sales → Sales Orders
2. Find SO-2026-050
3. Click "إنشاء توصيل"
4. Select warehouse
5. Enter recipient name
6. Enter quantities per line (re-entered from SO)
7. Click "إنشاء"
8. If credit exceeded: blocked → find approver → enter reason → retry

**Measure:** Time, clicks, credit block occurrences, time to resolve block

### After (Target)
1. Sales → Sales Orders → find SO-2026-050
2. Click "إنشاء توصيل" (lines prefilled, warehouse auto-suggested)
3. Enter recipient name
4. Click "إنشاء توصيل"
5. If credit exceeded: warning shown before entry → enter override reason → request routed to approver

**Pass criteria:**
- [ ] Time reduced by ≥40%
- [ ] Zero quantity re-entry errors
- [ ] Credit warning shown before quantities entered (not after)
- [ ] Override request visible in approver's inbox
- [ ] User confidence ≥4/5

---

## Scenario 4: Stock Adjustment for Damaged Goods

**Role:** Warehouse clerk
**Goal:** Record 5 damaged units of product "Widget A" in warehouse WH-01

### Before (Current State)
1. Navigate to Inventory → Stock Levels → find product
2. Notice discrepancy
3. Navigate to Inventory → Stock Adjustments
4. Click "تعديل جديد" (button may be hidden if permissions missing)
5. Select product
6. Select warehouse
7. Enter new quantity
8. Select reason: DAMAGE
9. Enter notes
10. Click "حفظ وترحيل التسوية" (may be disabled — lacks accounting:write or accounting:post)
11. Find accountant to post

**Measure:** Time, clicks, permission blocks, handoffs

### After (Target)
1. Inventory → Stock Levels → click "تسوية" on product row
2. Product and warehouse prefilled
3. Enter new quantity
4. Select reason: DAMAGE
5. Click "حفظ" (posts automatically with inventory:adjust permission)

**Pass criteria:**
- [ ] Time reduced by ≥50%
- [ ] Clicks reduced by ≥50%
- [ ] Zero permission blocks for users with inventory:adjust
- [ ] Zero handoffs to accountant
- [ ] User confidence ≥4/5

---

## Scenario 5: Create NCR from Goods Receipt

**Role:** Quality inspector
**Goal:** Report 10 defective units received on GR-2026-030

### Before (Current State)
1. Navigate to Procurement → Goods Receipts → post GR-2026-030
2. Navigate to Quality → NCRs
3. Click "إنشاء تقرير عدم مطابقة"
4. Select source type: Goods Receipt
5. Select source document: GR-2026-030
6. Select product, quantity: 10
7. Enter defect description
8. Select severity
9. Click "إنشاء"
10. Defective goods may already be put away

**Measure:** Time, clicks, source document lookups, put-away-before-NCR occurrences

### After (Target)
1. Procurement → Goods Receipts → open GR-2026-030 detail
2. Click "إنشاء تقرير عدم مطابقة" on defective line
3. GR, product, quantity prefilled
4. Enter defect description
5. Select severity
6. Click "إنشاء"
7. Put-away auto-blocked for this line

**Pass criteria:**
- [ ] Time reduced by ≥35%
- [ ] Zero source document lookup errors
- [ ] Zero put-away-before-NCR occurrences
- [ ] User confidence ≥4/5

---

## Scenario 6: Approve Pending Items (Unified Inbox)

**Role:** Supervisor
**Goal:** Review and approve all pending items requiring their action

### Before (Current State)
1. Check Production Orders → orders awaiting approval
2. Check Procurement → Requisitions → requisitions awaiting approval
3. Check Procurement → Purchase Orders → POs awaiting approval
4. Check Quality → NCRs → NCRs awaiting disposition
5. Check Sales → Sales Orders → orders awaiting confirm
6. Check Inventory → Adjustments → adjustments awaiting post

**Measure:** Pages checked, items missed, time to clear queue

### After (Target)
1. Dashboard → Approvals inbox → all pending items in one list
2. Click each item → deep-link to action
3. Approve/reject/start/complete from target page

**Pass criteria:**
- [ ] Pages checked reduced from 6 to 1
- [ ] Zero missed items (all pending actions visible)
- [ ] Time to clear queue reduced by ≥50%
- [ ] User confidence ≥4/5

---

## Scenario 7: Bulk Approve Purchase Requisitions

**Role:** Procurement supervisor
**Goal:** Approve 10 pending purchase requisitions

### Before (Current State)
1. Navigate to Procurement → Requisitions
2. For each of 10 requisitions:
   a. Click "موافقة"
   b. Confirm in dialog
   c. Wait for toast
   d. Repeat

**Measure:** Time, clicks, confirmations, errors

### After (Target)
1. Navigate to Procurement → Requisitions
2. Select 10 requisitions (multi-select)
3. Click "اعتماد المحدد" (bulk approve)
4. Confirm once
5. Review per-item results

**Pass criteria:**
- [ ] Time reduced by ≥70%
- [ ] Clicks reduced by ≥70%
- [ ] One confirmation (not 10)
- [ ] Per-item success/failure visible
- [ ] User confidence ≥4/5

---

## Scenario 8: Complete Production Order with Overproduction

**Role:** Production operator
**Goal:** Complete order for 100 units; already produced 95; trying to complete 10 good + 5 scrap = 15 (exceeds remaining 5)

### Before (Current State)
1. Navigate to Production Orders → open order
2. Click "إكمال"
3. Enter good output: 10, scrap: 5
4. Submit → blocked: "التجاوز يتطلب صلاحية اعتماد الإنتاج"
5. Find supervisor with production:approve
6. Supervisor: check override + enter reason
7. Resubmit → completes

**Measure:** Time, blocks, handoffs, reason capture

### After (Target)
1. Production Orders → open order
2. Click "إكمال"
3. Enter good output: 10, scrap: 5
4. System shows warning BEFORE submit: "تتجاوز الكمية المتبقية (5 وحدات)"
5. If operator has production:approve: check override + enter reason → complete
6. If not: request override routed to supervisor's inbox

**Pass criteria:**
- [ ] Overproduction warning shown before submit (not after)
- [ ] Zero surprise blocks at submit time
- [ ] Override reason captured in audit entry
- [ ] User confidence ≥4/5

---

## Scenario 9: Create Purchase Requisition to PO

**Role:** Procurement clerk
**Goal:** Create requisition for 200 units, convert to PO

### Before (Current State)
1. Navigate to Procurement → Requisitions → "طلب شراء جديد"
2. Enter department, notes
3. Add lines: product, quantity, unit, price
4. Click "حفظ"
5. Click "إرسال" → confirm
6. Supervisor: click "موافقة" → confirm
7. Click "إنشاء أمر شراء" → select supplier
8. Confirm lines (re-entered)
9. Click "حفظ" → PO created as draft
10. Click "موافقة" → PO approved
11. Click "إرسال" → PO sent

**Measure:** Steps, screens, re-entries, handoffs

### After (Target)
1. Dashboard → "طلب شراء جديد" quick create
2. Add lines (product, quantity); price auto-suggested from product cost
3. Click "حفظ وإرسال" (combined)
4. Supervisor: Approvals inbox → click "اعتماد"
5. Click "إنشاء أمر شراء" → select supplier → PO auto-created, auto-approved, auto-sent

**Measure:** Steps, screens, re-entries, handoffs

**Pass criteria:**
- [ ] Steps reduced from 11 to 5
- [ ] Screens reduced from 4 to 2
- [ ] Zero line re-entry errors
- [ ] User confidence ≥4/5

---

## Scenario 10: Find and Act on Low Stock Alert

**Role:** Inventory manager
**Goal:** Identify low-stock items and create purchase requisitions

### Before (Current State)
1. Dashboard → see "مخزون منخفض: X" KPI card
2. Click card → navigate to Inventory → Stock Levels
3. Filter by low stock
4. For each item: navigate to Procurement → Requisitions → create requisition
5. Re-enter product, quantity (from stock levels)

**Measure:** Screens navigated, data re-entered, items acted on

### After (Target)
1. Dashboard → click "مخزون منخفض" alert → deep-link to stock levels with low-stock filter applied
2. Select items → click "إنشاء طلب شراء" → requisition prefilled with product and suggested quantity
3. Click "حفظ وإرسال"

**Measure:** Screens navigated, data re-entered, items acted on

**Pass criteria:**
- [ ] Screens navigated reduced from 3 to 1
- [ ] Zero data re-entry from stock levels to requisition
- [ ] User confidence ≥4/5

---

## Test Administration

**Session length:** 45–60 minutes per user
**Users per scenario:** 5+
**Roles to test:** Operator, Clerk, Supervisor, Administrator
**Devices:** Desktop (1366×768 minimum), tablet (optional)

**Metrics to capture:**
| Metric | Definition |
|--------|------------|
| Time to complete | Seconds from goal start to goal achievement |
| Click count | All mouse/tap interactions |
| Navigation count | Page/screen transitions |
| Error count | Wrong selections, blocked actions, validation failures |
| Handoff count | Times user must involve another role |
| Confidence | User self-rating 1–5 after completion |
| Help requests | Times user asks for assistance |

**Success threshold:** A scenario passes if ≥4 of 5 users complete it without help, with time/clicks reduced by target percentage vs. baseline.
