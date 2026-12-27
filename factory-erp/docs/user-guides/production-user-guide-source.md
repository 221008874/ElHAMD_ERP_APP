# Production Module — Source Report for Arabic User Manual

**Module:** Production (`production`)
**Audience:** Operators, supervisors, administrators (non-technical)
**Language target:** Arabic (ar-EG), RTL
**Source:** `src/modules/production/` — pages, components, hooks, schemas, types, audit document
**Scope:** Documentation only. No code, database, or configuration changes.

---

## 1. Module Overview

The Production module plans, executes, and cost-tracks manufacturing work. It covers:

- **Bills of Materials (BOMs)** — recipes listing components, quantities, units, unit costs, and waste percentages for each product.
- **Routings** — sequences of production steps, each assigned to a work center with setup/run/queue/move/inspection times.
- **Work Centers** — machines or stations with capacity, cost per hour, overhead rate, and status.
- **Production Orders** — instructions to make a specific quantity of a product, using a frozen BOM snapshot and optional routing.
- **Production Lots (تشغيلة)** — a single machine load shared by multiple orders (e.g., one mixer charge packed into several SKUs).
- **MRP (Material Requirements Planning)** — calculates what to make/buy based on demand and stock, producing planned orders that can be released as production orders or purchase requisitions.

**Core rule set (from source):**
- A BOM must have at least one item, and every item must have a unit cost before saving.
- Only one active BOM per product+plant+effective window at a time (enforced via activation claims).
- Production order statuses: `pending` → `approved` → `processing` → `partially_completed` / `completed` → `cancelled`.
- A completion cannot exceed remaining planned quantity unless a user with `production:approve` overrides with a recorded reason.
- BOM cost is frozen at order creation (snapshot) so later BOM changes don't rewrite past order costs.
- Lots track planned vs. issued material weight per component, but do not post their own stock or journal entries — each member order still posts its own consumption entries.

---

## 2. Roles and Permissions

| Role | Typical permissions | What they can do |
|------|---------------------|------------------|
| Operator | `production:read`, `production:start`, `production:complete` | Start and complete production orders, record output/scrap/rework |
| Supervisor | `production:read`, `production:start`, `production:complete`, `production:approve` | Plus: approve orders, override overproduction limits |
| Administrator / Planner | `production:read`, `production:write`, `mrp:run`, `procurement:read` | Create BOMs/routings/work centers, run MRP, approve planned orders, release to production |

**Key rule:** A user cannot approve their own created order. The **Adopt** (اعتماد) button appears for an authorized colleague, not the creator.

**Important business rule:** Once an order is **completed** or **posted/transferred**, it cannot be edited or deleted. The only remedy is a reverse transaction (reverse / return / reversal).

---

## 3. Page-by-Page Guide

### 3.1 Production Orders Page (أوامر الإنتاج)

**Purpose:** List, create, and manage production orders.

**Statuses shown:** pending (مسودة/قيد الانتظار), approved (موافق عليه), processing (قيد التشغيل), partially_completed (مكتمل جزئياً), completed (مكتمل), cancelled (ملغي).

**Workflow — Create a new production order:**

1. Click the create button (أمر إنتاج جديد).
2. Fill the form:
   - **المنتج (Product)** — required. Select the finished good to produce.
   - **قائمة المواد (BOM)** — required. Select the BOM for that product. Lines are filtered to BOMs for the chosen product.
   - **التشغيلة (Lot)** — optional. Select a production lot if this order shares a machine load with other orders. Standalone orders do not need a lot.
   - **مركز التكلفة (Cost Center)** — optional.
   - **مستودع الإنتاج (Production Warehouse)** — required. Components are drawn from here; finished goods are received here. The system will not let you start an order without one.
   - **الكمية (Quantity)** — required. Must be greater than zero.
   - **تاريخ البداية (Start Date)** — optional.
   - **المسؤول له (Assigned To)** — optional operator assignment.
   - **ملاحظات (Notes)** — optional.
3. Click **إنشاء** (Create).

**Validation messages (from schema):**
- `المنتج مطلوب` — Product required.
- `قائمة المواد مطلوبة` — BOM required.
- `مستودع الإنتاج مطلوب — منه تُصرف المواد وتُستلم المنتجات` — Production warehouse required — materials are issued from it and finished goods are received into it.
- `الرجاء إدخال كمية صحيحة` / `يجب أن تكون الكمية أكبر من صفر` — Enter a valid quantity; must be greater than zero.

**Workflow — Approve an order (supervisor/planner):**
- Find the order in the list (status: pending).
- Click **اعتماد** (Approve). The order moves to `approved`.
- You cannot approve an order you created yourself.

**Workflow — Start an order (operator):**
- Find the order (status: approved).
- Click **بدء** (Start). The order moves to `processing`. A warehouse must already be set; otherwise start is refused.

**Workflow — Complete an order (operator):**
- Open the order detail.
- Enter **الإنتاج السليم (good output)** and **الهالك (scrap)** quantities.
- The sum must not exceed remaining planned quantity. If it does:
  - Without `production:approve`: blocked — message: `التجاوز يتطلب صلاحية اعتماد الإنتاج (production:approve) — راجع مشرف الإنتاج.`
  - With `production:approve`: check **تجاوز الحد المسموح** and enter **سبب التجاوز** (reason, required). The reason is written to the completion audit entry.
- Click **إكمال** (Complete).

**Workflow — Short-close an order:**
- If production ends with unproduced quantity, close with **إغلاق قصير (short-close)**.
- Field: `shortClosed` = true, `shortCloseReason` = reason text.
- Remaining quantity is not produced.

**Workflow — Cancel an order:**
- Click **إلغاء** then confirm. Status becomes `cancelled`.

**Expected results after actions:**
- On start: order status = processing; `startedBy`, `startedAt` stamped.
- On complete: order status = completed/partially_completed; cost fields populated (`totalMaterialCost`, `totalLaborCost`, `totalOverheadCost`, `totalProductionCost`, `unitCost`); journal entry IDs posted (`materialIssueEntryId`, `laborEntryId`, `overheadEntryId`, `completionEntryId`, `scrapEntryId`, `varianceEntryId`).
- On cancel: status = cancelled; no further completions allowed.

### 3.2 Production Order Detail Page (تفاصيل أمر الإنتاج)

**Purpose:** View full order information, stages, cost reconciliation, and overproduction overrides.

**Sections:**
- **Order header:** order number, product, BOM (with version), lot number, quantity, produced quantity, scrapped quantity, status, assigned to, dates, notes.
- **Stages:** routing steps with work center, setup time, run time, queue time, move time, inspection time.
- **Cost reconciliation:** expected vs. actual material/labor/overhead cost; `productionVariance` = actual − expected.
- **Completions:** history of completion entries with journal entry IDs.
- **Overproduction override:** shown only when a completion exceeds remaining quantity. Requires `production:approve` permission and a recorded reason.

**Key fields explained:**
- `producedQuantity` — cumulative good output across all completions.
- `scrappedQuantity` — cumulative scrapped units (consumed materials, never received to finished goods).
- `reworkQuantity` — units sent to rework (memo only, never added to produced).
- `shortClosed` — true when closed with remaining unproduced quantity.
- `bomSnapshot` — frozen copy of the BOM at creation (items + totalCost). Immutable. Present on orders created after migration; absent on pre-migration orders.
- `totalMaterialCost`, `totalLaborCost`, `totalOverheadCost`, `totalProductionCost`, `unitCost` — populated on completion.
- `expectedMaterialCost`, `expectedLaborCost`, `expectedOverheadCost`, `expectedProductionCost` — snapshots from routing at creation.
- `productionVariance` — actual total production cost minus expected total production cost.

### 3.3 Production Dashboard Page (لوحة تحكم الإنتاج)

**Purpose:** Executive summary of production performance.

**KPI cards:** orders by status counts, production output, scrap rate, cost variance (from source context).

**Orders by status:** breakdown of all production orders grouped by status (pending, approved, processing, partially_completed, completed, cancelled).

**Use:** Supervisors and administrators use this to see at a glance how many orders are in each state and where bottlenecks exist.

### 3.4 Production Lots Page (التشغيلات / التشاغيل)

**Purpose:** Manage production lots — shared machine loads grouped across multiple orders.

**Lot lifecycle statuses:**
- `planned` — created, not yet started.
- `in_progress` — machine load issued; member orders running.
- `completed` — all member work finished.
- `cancelled` — lot cancelled before or during run.

**Fields:**
- **رقم التشغيلة (Lot Number)** — auto-generated from the `PLOT` counter.
- **اسم (Name)** — operator-entered name.
- **الوزن الكلي (Weight Kg)** — total machine-load weight in kilograms (e.g., 300 kg of chocolate batter). Used to validate that member orders don't exceed remaining weight.
- **الوزن المُخصَّص (Allocated Weight Kg)** — weight already committed to attached member orders.
- **عدد الأوامر (Order Count)** — number of member production orders.
- **الكمية الإجمالية للأوامر (Total Order Quantity)** — sum of member order quantities.
- **ملاحظات (Notes)** — free reference (machine number, shift, mix-sheet page).

**Weight variance:** Each lot compares planned vs. issued material per component:
- **overIssued** — issued meaningfully above planned.
- **underIssued** — issued meaningfully below planned.
- **matched** — no meaningful difference.
- **missingIssued** — planned components with no issued weight.
- **missingPlanned** — issued materials with no planned component.

**Workflow — Create a lot:**
1. Enter name, optional weight (kg), optional notes.
2. Save. Lot status = `planned`.

**Workflow — Attach orders to a lot:**
- When creating a production order, select the lot in the **التشغيلة** field.
- The system validates the order's BOM requirement against remaining lot weight before attaching.

**Workflow — Start a lot:**
- Enter issued quantities per component (what the machine actually took).
- Status moves to `in_progress`. `issuedAt`, `issuedBy` stamped.

**Workflow — Complete / Cancel a lot:**
- Complete: status = `completed`; `completedAt` stamped.
- Cancel: status = `cancelled`; `cancelReason` recorded; `cancelledAt` stamped.

### 3.5 BOMs Page (قوائم المواد)

**Purpose:** Create, edit, archive, activate bills of materials. Each BOM is a recipe for one product.

**Fields:**
- **المنتج (Product)** — required.
- **اسم القائمة (Name)** — required.
- **الإصدار (Version)** — required (e.g., `1.0`, `2.0`).
- **الملاحظات (Notes)** — optional.
- **المصنع (Plant)** — optional scope.
- **تاريخ البداية / تاريخ الانتهاء (Effective From / To)** — optional. If both set, end must be after start.
- **البنود (Items)** — at least one required. Each item:
  - **المنتج (Component Product)** — required.
  - **الكمية (Quantity)** — required, > 0.
  - **الوحدة (Unit)** — required.
  - **تكلفة الوحدة (Unit Cost)** — required before saving (must be a number ≥ 0).
  - **نسبة الهدر % (Waste %)** — optional, 0–100.

**Validation messages:**
- `يجب إضافة عنصر واحد على الأقل في قائمة المواد` — at least one item required.
- `تكلفة الوحدة مطلوبة لكل بند قبل الحفظ` — unit cost required for every line before saving.
- `تاريخ الانتهاء يجب أن يكون بعد تاريخ البداية` — end date must be after start date.

**BOM statuses:** `active`, `inactive`, `draft`, `archived`.

**Workflow — Create a BOM:**
1. Fill product, name, version, items (each with product, quantity, unit, unit cost, optional waste %).
2. Click **حفظ**. BOM is created as `draft` or `inactive`.

**Workflow — Activate a BOM:**
- Only one active BOM per product+plant+window. Activating a BOM with an overlapping window for the same product+plant fails; retry after the conflicting activation completes.
- Click **تفعيل** (Activate). Status becomes `active`.

**Workflow — Archive a BOM:**
- Click **أرشفة** (Archive). Status becomes `archived`. Archived BOMs are not used for new orders.

**Workflow — Revisions:**
- Open **مراجعات قائمة المواد** (BOM Revisions) from a BOM.
- Create a new revision: enter version (suggested as next minor, e.g. `1.0` → `1.1`) and change reason (required). The revision copies current items as-is.
- Table columns: review number, version, change reason, by, date, items count, cost (difference from current), status.
- **اعتماد (Approve)** a draft revision — promoted to current; items/total cost roll to the live BOM; new production orders use the new lines. Any previously approved revision is superseded.
- **إلغاء (Supersede/Cancel)** a draft revision — remains cancelled, does not affect current BOM or orders.

**Cost Sheet (ورقة تكلفة الخلطة):**
- Opens from a BOM. Prints one production unit's cost.
- Source selector: live BOM or any saved revision snapshot (read-only).
- Table rows per component: raw material name/code, quantity + unit, price, mix % (only if all lines share the same unit), waste %, line total.
- Footer: total material cost, inclusive of waste (effective total cost), material cost per production unit, package cost (if package size set on the finished product).
- **Note:** The stored total is waste-inclusive (`unitCost × qty × (1 + waste%)`). The computed sheet total is waste-exclusive; a difference warning appears if they diverge beyond 0.005.

### 3.6 Routings Page (مسارات الإنتاج)

**Purpose:** Define production routes — sequences of steps for a product.

**Fields:**
- **المنتج (Product)** — required.
- **اسم المسار (Name)** — required.
- **الإصدار (Version)** — required.
- **الخطوات (Steps)** — each step:
  - **رقم الخطوة (Step Number)** — sequence order.
  - **الاسم (Name)** — step name.
  - **وصف (Description)** — optional.
  - **مركز العمل (Work Center)** — required.
  - **وقت الإعداد (Setup Time Minutes)** — required.
  - **وقت التشغيل (Run Time Minutes)** — required.
  - **الكمية لكل خطوة (Quantity Per Step)** — required.
  - **وقت الانتظار (Queue Time Minutes)** — optional.
  - **وقت النقل (Move Time Minutes)** — optional.
  - **وقت الفحص (Inspection Time Minutes)** — optional.
  - **ملاحظات (Notes)** — optional.
  - **المهارات المطلوبة (Required Skills)** — optional list.
- **التكاليف المعيارية (Standard Costs):** material per unit, labor per unit, overhead per unit, estimated cost per unit.

**Routing statuses:** `active`, `inactive`, `draft`, `archived`.

**Workflow:** Create routing → add steps → activate. Only one active routing per product+plant+window (same claim-document concurrency pattern as BOM activation).

**Expected results:** Activated routing provides `expectedMaterialCost`, `expectedLaborCost`, `expectedOverheadCost` snapshots to new production orders.

### 3.7 Work Centers Page (مراكز العمل)

**Purpose:** Define machines/stations where production steps execute.

**Fields:**
- **الاسم (Name)** — required.
- **الكود (Code)** — required.
- **الوصف (Description)** — optional.
- **المستودع (Warehouse)** — optional.
- **السعة (Capacity)** — required number.
- **وحدة السعة (Capacity Unit)** — required (e.g., units/hour, kg/hour).
- **تكلفة الساعة (Cost Per Hour)** — required.
- **سعر النفقات العامة للساعة (Overhead Rate)** — optional, defaults to 0.
- **العملة (Cost Currency)** — optional.
- **وقت الإعداد بالدقائق (Setup Time Minutes)** — optional.
- **الحالة (Status):** `active`, `inactive`, `maintenance`, `breakdown`.
- **الكفاءة (Efficiency)** — optional percentage.
- **التشغيل (Utilization)** — optional percentage.
- **جدول الصيانة (Maintenance Schedule)** — optional.
- **تاريخ الصيانة الأخير / التالي (Last / Next Maintenance Date)** — optional.
- **المشغلون المعينون (Assigned Operators)** — optional list.
- **المهارات (Skills)** — optional list.

**Workflow:** Create work center → set status → assign operators/skills. Work centers with status `maintenance` or `breakdown` should not be assigned to active routing steps.

### 3.8 Capacity Planning Page (تخطيط الطاقة الإنتاجية)

**Purpose:** Plan production capacity over a date range.

**Fields:**
- **نطاق التاريخ (Date Range)** — start and end dates.
- **ساعات العمل (Working Hours)** — hours per day.
- **أيام العمل (Working Days)** — days per week.
- **مركز العمل (Work Center)** — select one or more.

**Output:** Shows available capacity vs. planned load per work center over the range. Used by planners to confirm the plant can absorb the planned production orders before releasing them.

### 3.9 MRP Dashboard Page (لوحة تحكم MRP)

**Purpose:** Run Material Requirements Planning and act on results.

**Workflow — Run MRP:**
1. Click **تشغيل MRP** (Run MRP).
2. The system reads open purchase orders (if user has `procurement:read`) as scheduled receipts; without that permission, the run still proceeds but excludes PO receipts.
3. Results: planned orders (what to make/buy), exceptions (shortages, overages).

**Actions on planned orders:**
- **اعتماد (Approve)** — approves a planned order.
- **إلغاء (Cancel)** — cancels a planned order.
- **تحويل إلى طلب شراء (Convert to Requisition)** — converts a planned order into a purchase requisition (sends to procurement module).
- **الإفراج كأمر إنتاج (Release to Production Order)** — releases a manufacturing planned order as a production order. Order and planned-order status flip together; both lists are refreshed.

**MRP exceptions:** Shortages, overages, and other planning flags shown for review before acting.

---

## 4. Step-by-Step Workflows (Operator View)

### Workflow A: Create and run a standalone production order

1. **Production Orders → إنشاء أمر إنتاج جديد.**
2. Select **المنتج**, **قائمة المواد**, **مستودع الإنتاج**, **الكمية**, optional **تاريخ البداية**, **المسؤول له**, **ملاحظات**.
3. Click **إنشاء**. Order = `pending`.
4. **Supervisor:** open order → **اعتماد**. Order = `approved`.
5. **Operator:** open order → **بدء**. Order = `processing`. (Requires warehouse set.)
6. **Operator:** at completion, enter good output and scrap. If total exceeds remaining:
   - Operator without `production:approve` → blocked.
   - Supervisor with `production:approve` → check override + reason → complete.
7. Order = `completed`. Costs and journal entries posted.

### Workflow B: Run orders as a lot (shared machine load)

1. **Production Lots → إنشاء تشغيلة.** Enter name, weight (kg), notes. Status = `planned`.
2. **Production Orders → إنشاء أمر إنتاج.** For each SKU, select the same lot in **التشغيلة**. System validates each order's weight against remaining lot weight.
3. **Production Lots → بدء التشغيلة.** Enter issued quantities per component (what the machine actually took). Status = `in_progress`.
4. Run each member order to completion normally (Workflow A steps 4–6).
5. **Production Lots → إكمال التشغيلة.** Status = `completed`. Review weight variance table (planned vs. issued per component).

### Workflow C: Revise a BOM

1. **BOMs → open a BOM → مراجعات قائمة المواد.**
2. **إنشاء مراجعة جديدة:** enter new version (suggested auto) + change reason (required). Revision copies current items.
3. Table shows revision vs. current cost difference.
4. **Supervisor:** **اعتماد** → revision becomes current BOM. New orders use new lines.
5. Or: **إلغاء** → revision stays cancelled; current BOM unchanged.

### Workflow D: Run MRP and release

1. **MRP Dashboard → تشغيل MRP.**
2. Review planned orders and exceptions.
3. For each planned order: **اعتماد**, **إلغاء**, **تحويل إلى طلب شراء**, or **الإفراج كأمر إنتاج**.
4. Released orders appear in Production Orders with status `pending`; proceed through Workflow A.

---

## 5. Field Reference (Arabic labels → meaning)

| Arabic label | English | Where used | Required? | Notes |
|---|---|---|---|---|
| المنتج | Product | Order form, BOM, routing, batch dialog | Yes | Finished good or component |
| قائمة المواد | BOM | Order form, BOM form | Yes | Recipe for the product |
| التشغيلة | Lot | Order form, batch dialog, lots page | No | Shared machine load |
| مركز التكلفة | Cost Center | Order form | No | Accounting dimension |
| مستودع الإنتاج | Production Warehouse | Order form | Yes | Components drawn from / FG received to |
| الكمية | Quantity | Order form, BOM item, batch line | Yes | Must be > 0 |
| تاريخ البداية | Start Date | Order form | No | Planned start |
| المسؤول له | Assigned To | Order form | No | Operator owner |
| ملاحظات | Notes | Order form, lot, BOM, routing | No | Free text |
| اسم القائمة | BOM Name | BOM form | Yes | Display name |
| الإصدار | Version | BOM, routing | Yes | e.g. 1.0, 2.0 |
| الوحدة | Unit | BOM item | Yes | Unit of measure |
| تكلفة الوحدة | Unit Cost | BOM item | Yes | Must be ≥ 0; required before save |
| نسبة الهدر % | Waste % | BOM item | No | 0–100 |
| تاريخ البداية / الانتهاء | Effective From / To | BOM, routing | No | End must be after start |
| اسم المسار | Routing Name | Routing form | Yes | |
| رقم الخطوة | Step Number | Routing step | Yes | Sequence |
| وقت الإعداد | Setup Time | Routing step | Yes | Minutes |
| وقت التشغيل | Run Time | Routing step | Yes | Minutes |
| اسم / كود | Work Center Name / Code | Work center form | Yes | |
| السعة | Capacity | Work center | Yes | Number |
| وحدة السعة | Capacity Unit | Work center | Yes | e.g. unidades/hora |
| تكلفة الساعة | Cost Per Hour | Work center | Yes | |
| سعر النفقات العامة للساعة | Overhead Rate | Work center | No | Defaults to 0 |
| الحالة | Status | All pages | Yes | active/inactive/draft/archived or order statuses |
| رقم التشغيلة | Lot Number | Lots page | Auto | From PLOT counter |
| الوزن الكلي | Weight Kg | Lots page | No | Machine-load weight |
| الإنتاج السليم | Good Output | Completion | Yes | Units received to FG |
| الهالك | Scrap | Completion | Yes | Consumed, not received |
| سبب التجاوز | Override Reason | Overproduction override | Conditional | Required when overriding |
| تجاوز الحد المسموح | Override Enabled | Overproduction override | Conditional | Requires production:approve |
| اعتماد | Approve | Order, BOM revision, planned order | Permission | Authorized colleague only |
| إلغاء | Cancel / Supersede | Order, planned order, BOM revision | Permission | |
| بدء | Start | Order | Permission | Moves to processing |
| إكمال | Complete | Order | Permission | Posts costs + journal entries |
| إغلاق قصير | Short Close | Order | Permission | Close with unproduced remainder |
| تحويل إلى طلب شراء | Convert to Requisition | Planned order | Permission | Sends to procurement |
| الإفراج كأمر إنتاج | Release to Production Order | Planned order | Permission | Creates production order |
| مراجعة | Revision | BOM revisions | | Versioned snapshot |
| سبب التغيير | Change Reason | BOM revision | Yes | Required for new revision |
| التكلفة (الفرق عن الحالي) | Cost Difference | BOM revisions table | | vs. current BOM total cost |

---

## 6. Error Messages and Blocks (from source)

| Message (Arabic) | Meaning | What to do |
|---|---|---|
| `المنتج مطلوب` | Product not selected | Choose a product |
| `قائمة المواد مطلوبة` | BOM not selected | Choose a BOM for the product |
| `مستودع الإنتاج مطلوب — منه تُصرف المواد وتُستلم المنتجات` | No warehouse | Select production warehouse before starting |
| `الرجاء إدخال كمية صحيحة` / `يجب أن تكون الكمية أكبر من صفر` | Invalid quantity | Enter a number > 0 |
| `تكلفة الوحدة مطلوبة لكل بند قبل الحفظ` | Missing unit cost | Enter unit cost for every BOM line |
| `يجب إضافة عنصر واحد على الأقل في قائمة المواد` | Empty BOM | Add at least one component line |
| `تاريخ الانتهاء يجب أن يكون بعد تاريخ البداية` | Date range invalid | Set end date after start date |
| `التجاوز يتطلب صلاحية اعتماد الإنتاج (production:approve) — راجع مشرف الإنتاج.` | Overproduction blocked | Ask supervisor with approve permission |
| `اختر المنتج وقائمة المواد وأدخل كمية أكبر من صفر لكل بند.` | Batch dialog invalid | Fill every batch line completely |
| `لا تكفي التشغيلة: العجز {X} كغ.` | Lot weight insufficient | Reduce quantities or choose a lot with more remaining weight |
| `بعض مكونات البنود لا يمكن وزنها...` | Non-weightable units | Some components aren't weight-based; full weight check not possible |
| `يجب أن يحتوي أمر التشغيلة المتعدد على بند واحد على الأقل` | Batch needs a line | Keep at least one batch line |
| `فشل إنشاء أوامر التشغيلة` | Batch creation failed | See error details; check lot, warehouse, dates |
| `فشل إنشاء المراجعة.` | BOM revision create failed | Retry; check version + reason filled |
| `فشل اعتماد المراجعة.` / `فشل إلغاء المراجعة.` | BOM revision action failed | Retry; check permissions |

**Hard blocks (cannot proceed):**
- Cannot start an order without a production warehouse.
- Cannot complete with good+scrap exceeding remaining quantity unless `production:approve` override + reason.
- Cannot approve your own created order.
- Cannot edit/delete a completed order (only reverse transactions).
- Cannot have two active BOMs/routings with overlapping windows for the same product+plant.
- Cannot save a BOM without unit cost on every line.
- Cannot activate a BOM/routing that overlaps an existing active one for same product+plant+window.

---

## 7. Common Problems and Solutions

| Problem | Likely cause | Solution |
|---|---|---|
| Order won't start | No warehouse selected | Edit order → set **مستودع الإنتاج** → start |
| Completion blocked at over limit | Good + scrap > remaining quantity | Reduce quantities, or supervisor applies **تجاوز الحد المسموح** + reason |
| "تجاوز يتطلب صلاحية اعتماد الإنتاج" | User lacks `production:approve` | Ask supervisor to complete the override |
| BOM save blocked | A line lacks unit cost | Enter unit cost for every line (≥ 0) |
| BOM activation fails | Overlapping active window for same product+plant | Wait for conflicting activation, or adjust effective dates |
| Lot weight insufficient | Member orders exceed remaining lot weight | Reduce order quantities or increase lot weight |
| MRP run excludes purchase orders | User lacks `procurement:read` | Run still works; ask admin to grant permission if PO receipts needed |
| Planned order won't release | Missing permission or validation failure | Check `production:write`; review error message |
| Cost variance high | Actual costs differ from routing standards | Review `productionVariance`; check BOM snapshot vs. current costs |

---

## 8. Warnings and Business Rules (from source)

1. **BOM cost is frozen at order creation.** The `bomSnapshot` is immutable. Later BOM changes do not affect existing orders. (Pre-migration orders may lack the snapshot.)
2. **Completion writes journal entries.** Each completion posts material issue, labor, overhead, FG receipt, scrap, and variance entries. Multiple partial completions post multiple entry sets (tracked in `*EntryIds` arrays).
3. **Scrap is expensed, not capitalized.** `scrapMaterialCost` is split out of `totalMaterialCost` and expensed to the scrap account.
4. **Unit cost = totalProductionCost / producedQuantity.** Populated on completion.
5. **Lots do not post their own stock.** Each member order still consumes `BOM items × (produced + scrap)` and posts its own F1–F5 entries. The lot records the machine load for traceability only.
6. **Weight variance uses an epsilon of 1e-9** to absorb float noise. Small differences are treated as matched.
7. **Overproduction gate (decision C):** good output + scrap ≤ planned quantity by default. Override requires `production:approve` + recorded reason.
8. **No self-approval.** The user who created an order cannot approve it.
9. **Revisions are versioned snapshots.** Approving a revision supersedes any previously approved revision; new orders use the new lines. Cancelled revisions never affect current BOM or orders.
10. **One active BOM/routing per product+plant+window.** Enforced via activation claim documents with optimistic concurrency.

---

## 9. Realistic Examples

### Example 1: Produce 1,000 units of a chocolate bar

**Setup:**
- Product: "Chocolate Bar 50g", unit = "piece".
- BOM v1.0: cocoa mass 0.15 kg @ $4.00/kg, sugar 0.08 kg @ $1.20/kg, milk powder 0.04 kg @ $3.00/kg, wrapper 1 @ $0.05/pc. Waste 2%.
- Routing: Mixing (work center WC-01, setup 30 min, run 5 min/100pc), Molding (WC-02, setup 15, run 3), Wrapping (WC-03, setup 10, run 2).

**Operator creates order:**
- Product: Chocolate Bar 50g; BOM: v1.0; Quantity: 1000; Warehouse: WH-Production.
- Order = pending.

**Supervisor approves.** Order = approved.

**Operator starts.** Order = processing. Material held at WH-Production.

**Operator completes:** good output 980, scrap 20. Total 1,000 = planned. No override needed.
- Costs posted: totalMaterialCost, totalLaborCost, totalOverheadCost, totalProductionCost.
- unitCost = totalProductionCost / 980.
- `productionVariance` = actual − expected.

**Journal entries:** F1 material issue, labor absorption, overhead absorption, FG receipt (980 units), scrap expense (20 units' material), variance entry.

### Example 2: Overproduction override

**Scenario:** Order for 500 units. Already produced 480. Operator tries to complete 30 good + 5 scrap = 35. Remaining = 20. 35 > 20 → blocked.

**Resolution:** Supervisor with `production:approve` opens completion, checks **تجاوز الحد المسموح**, enters reason: "إنتاج إضافي لطلب عملاء عاجل". Completion proceeds. Reason written to audit entry.

### Example 3: Lot with shared machine load

**Scenario:** Chocolate batter mixer charged once with 300 kg. Three SKUs packed from same load: jars (200g), tubs (500g), pails (2kg).

**Lot:** name = "Batter Mix Shift A", weightKg = 300. Status = planned.

**Three orders created, each selecting the lot.** System validates each order's batter requirement against remaining 300 kg.

**Lot started:** operator enters issued quantities per component (e.g., cocoa 120 kg vs planned 115 kg). Weight variance row shows overIssued for cocoa.

**Each order completed independently.** Lot completed after all three finish.

### Example 4: BOM revision

**Current BOM v1.0 total cost: $2.45/unit.**

**Engineering changes cocoa amount.** New revision v1.1:
- Copy items, adjust cocoa quantity, change reason: "تقليل كمية الكاكاو ١٠٪ بناءً على التجربة".
- Cost difference shown: +$0.12 vs current.

**Supervisor approves v1.1.** v1.1 becomes current BOM ($2.57/unit). v1.0 superseded. New production orders use v1.1 lines and cost. Existing in-flight orders keep v1.0 snapshot.

---

## 10. Role Differences Summary

| Action | Operator | Supervisor | Administrator / Planner |
|---|---|---|---|
| Create production order | Yes | Yes | Yes |
| Approve own order | No | No | No |
| Approve colleague's order | No | Yes (`production:approve`) | Yes |
| Start order | Yes | Yes | Yes |
| Complete order | Yes | Yes | Yes |
| Override overproduction | No | Yes | Yes |
| Short-close order | Yes | Yes | Yes |
| Cancel order | Yes | Yes | Yes |
| Create/edit BOM | No | No | Yes |
| Activate/archive BOM | No | No | Yes |
| BOM revision create | No | No | Yes |
| BOM revision approve | No | Yes | Yes |
| Create routing/work center | No | No | Yes |
| Run MRP | No | No | Yes |
| Release planned order to production | No | No | Yes |
| Convert to requisition | No | No | Yes |
| View lots/dashboard | Yes | Yes | Yes |

---

## 11. Screen References (HTML screenshots available)

| Page | Screenshot file |
|---|---|
| Production Orders | `screens/production-orders/ProductionOrders.html` |
| Production Dashboard | `screens/production-dashboard/ProductionDashboard.html` |
| Production Order Detail | `screens/production-order-detail/ProductionOrderDetail.html` |
| Production Lots | `screens/production-lots/ProductionLots.html` |
| Create Production Order | `screens/create-production-order/CreateProductionOrder.html` |

These HTML files can be rendered to capture UI layout for the Arabic manual.

---

## 12. Source Files Audited

| File | Purpose |
|---|---|
| `pages/ProductionOrdersPage.tsx` | Order list + create/approve/start/complete/cancel/short-close |
| `pages/ProductionOrderDetailPage.tsx` | Order detail, stages, cost reconciliation, overproduction |
| `pages/ProductionDashboardPage.tsx` | KPI cards, orders by status |
| `pages/ProductionLotsPage.tsx` | Lot lifecycle, weight variance |
| `pages/BomsPage.tsx` | BOM CRUD, revisions, cost sheet |
| `pages/RoutingsPage.tsx` | Routing steps, work centers, status transitions |
| `pages/WorkCentersPage.tsx` | Work center create, capacity, status |
| `pages/CapacityPlanningPage.tsx` | Capacity plan date range, hours, work centers |
| `pages/MrpDashboardPage.tsx` | MRP runs, results, planned orders, exceptions |
| `components/ProductionOrderForm.tsx` | Order creation form fields + validation |
| `components/BomForm.tsx` | BOM line items, unit costs, UOM |
| `components/OverproductionOverride.tsx` | Overproduction gate + reason |
| `components/BatchOrderDialog.tsx` | Multi-order batch creation + lot capacity check |
| `components/BomRevisionsDialog.tsx` | BOM revision create/approve/supersede |
| `components/BomCostSheetDialog.tsx` | Cost sheet: live vs revision, per-unit cost |
| `hooks/useProduction.ts` | Mutations for orders, lots, BOMs, routings, work centers |
| `hooks/useMrp.ts` | MRP run, planned order approve/cancel/convert/release |
| `schemas/productionOrderSchema.ts` | Order form Zod validation (Arabic messages) |
| `schemas/bomSchema.ts` | BOM form Zod validation (Arabic messages) |
| `orderGuidance.ts` | Next-action guidance by status + permissions |
| `mrpReports.ts` | MRP report row builders, Arabic labels |
| `operations-clarity-audit.md` | Per-operation clarity audit |
| `types/firebase/production_orders.ts` | ProductionOrder type (statuses, cost fields, snapshots) |
| `types/firebase/production_lots.ts` | ProductionLot type, weight variance helpers |
| `types/firebase/production_routings.ts` | ProductionRouting, RoutingStep types |
| `types/firebase/work_centers.ts` | WorkCenter type, statuses |
| `types/firebase/boms.ts` | Bom, BomItem types |
| `types/firebase/common.ts` | ProductionOrderStatus, Status, Timestamps |

---

## 13. Conversion Notes for Arabic Manual

- **RTL layout:** All pages use `direction: rtl` via Arabic locale (`ar-EG`). Numbers are Arabic-Indic via `fmtNum` from `lib/arLocale`.
- **Currency:** Arabic formatting via `fmtCurrency`.
- **Timestamps:** `fmtTimestamp` for display.
- **Status badges:** `StatusBadge` component maps statuses to Arabic labels via `statusLabelsAr`.
- **Permission names:** Keep English permission strings in parentheses (`production:approve`, `procurement:read`) for admin reference.
- **Do not invent screens or features.** Every field, button, and message above exists in source code.
- **Existing references:** `docs/USER_GUIDE_AR.md` (general guide style), `docs/AR_UI_GLOSSARY.md` (standard Arabic term mappings).
