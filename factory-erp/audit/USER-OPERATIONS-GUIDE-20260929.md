# El-Hamd ERP — User Operations Guide

**Generated:** 2026-09-29 · **Source:** static analysis of the committed tree (`7736d60`)
**UI language:** Arabic (RTL). All labels quoted verbatim from the code.

> This document describes **every operation a user can perform**, the exact steps, the document
> status lifecycles, the dependencies between operations, and the guards that block them.
> Where the code has a capability with **no screen**, it is listed explicitly as unreachable rather
> than presented as a procedure.

---

## PART 0 — START HERE: THE PREREQUISITE CHAIN

Nothing transactional works until this chain is complete. The order matters.

```
[0]  Firebase Auth user + roleId claim          →  roles/{roleId} doc must exist
[1]  Chart of Accounts                          (Posting › Chart of Accounts)
[2]  Accounting Settings                        (Posting › Accounting Settings)
       currency · fiscalYearStartMonth · autoPostEnabled
       + every default*AccountId → must point to an ACTIVE, allowPosting LEAF account
[3]  Fiscal Period with status = 'open'         (Posting › Fiscal Periods)
       covering today's date.   Closing a period additionally needs
       defaultRetainedEarningsAccountId
[4]  Tax codes / Cost centres / FX rates        (optional)
[5]  General Settings                           (Settings › General)
       companyName · taxId · defaultWarehouseId · allowNegativeStock
[6]  Master data:  Categories → Products → Suppliers · Customers
                  Warehouses → Locations
[7]  Default warehouse chosen in General Settings
────────────────────── transactions may now begin ──────────────────────
```

### The universal posting gate

Every posting operation (goods receipt, production completion, delivery completion, purchase
return, sales return, invoice, payment, depreciation) runs the same `checkPostingReadiness` gate —
in the UI *before* submit, and again server-side. Five checks:

| Check | Message the user sees |
|---|---|
| Settings loadable | `تعذر تحميل إعدادات المحاسبة — تحقق من الاتصال ثم أعد المحاولة.` |
| Auto-posting enabled | `الترحيل التلقائي متوقف في إعدادات المحاسبة — فعّله أو رحّل القيد يدوياً قبل إتمام العملية.` |
| Required account set | `الحساب الافتراضي غير مضبوط: {label} — اضبطه في إعدادات المحاسبة.` |
| Account still exists | `{label} يشير إلى حساب محذوف — حدّث إعدادات المحاسبة قبل الإتمام.` |
| Open fiscal period | `لا توجد فترة محاسبية مفتوحة تغطي تاريخ العملية {date} — افتح الفترة أولاً.` |

**Required accounts per flow** — this is why Accounting Settings must be configured first:

| Flow | Required default accounts |
|---|---|
| Goods receipt / Purchase return | Inventory, Payables |
| Supplier invoice | Inventory, Payables (+ VAT Receivable if taxed) |
| Sales delivery / Sales return | Receivables, Revenue, COGS, Inventory (+ VAT Payable if taxed) |
| Payment | Cash or Bank (by method) + Payables or Receivables (by direction) |
| Production completion | WIP, Inventory, Labor Clearing, Mfg Overhead, Finished Goods, Production Variance |
| Depreciation | Depreciation Expense, Accumulated Depreciation |

**Production costing degrades gracefully:** Labor Clearing, Manufacturing Overhead, Finished Goods
and Production Variance are only required *if a routing exists with standard costs*. Material and
Inventory are always required — a missing material cost **aborts** the completion rather than
booking finished goods at zero cost.

---

## PART 1 — NAVIGATION & ACCESS

Sidebar visibility is permission-gated; a greyed item shows its required permission.

| Menu | Read gate | Children |
|---|---|---|
| Dashboard | — | — |
| Users | `users:read` | — |
| Roles | `roles:read` | — |
| Audit Logs | `audit:read` | — |
| Categories / Products / Suppliers / Customers / Warehouses / Locations | per-entity `:read` | — |
| Documents | `documents:read` | — |
| **Inventory** | `inventory:read` | Dashboard · Stock Levels · Movements · Transfers · Adjustments · Lots · Serial Numbers · Warehouse Layout · Stocktakes |
| **Procurement** | `procurement:read` | Dashboard · Requisitions · Purchase Orders · Goods Receipts |
| **Production** | `production:read` | Dashboard · BOMs · Orders · Work Centers · Routings · MRP |
| **Sales** | `sales:read` | Dashboard · Quotations · Orders · Deliveries · Price Lists |
| Reports | `reports:read` | — |
| **Quality** | `quality:read` | Dashboard · Inspections · NCRs · CAPAs |
| **Assets** | `assets:read` | Dashboard · List · Work Orders · Maintenance Plans · Spare Parts · Depreciation (`+accounting:read`) |
| **Accounting** | `accounting:read` | Chart of Accounts · Fiscal Periods · Settings · Supplier Invoices (`+procurement:read`) · Payments · Journal Entries · Customer Invoices (`+sales:write`) · Credit Notes · Financial Masters · Reports |
| **Settings** | — | Profile · Change Password · Notifications · General (`settings:read`) |

### Permissions (50 total)

`users:` · `roles:` · `products:` · `categories:` · `suppliers:` · `customers:` · `warehouses:` ·
`locations:` · `inventory:` · `procurement:` · `production:` · `quality:` · `assets:` ·
`maintenance:` · `sales:` · `reports:` · `audit:` · `settings:` · `documents:` · `accounting:` ·
`admin:` — each `:read` / `:write` (+ `:approve` for procurement/production/sales, `:post` for
accounting, `:delete` for master data and users, `:export` for reports).

### Built-in roles

| Role | Notes |
|---|---|
| **owner** | Bypasses every check. Cannot be assigned to anyone. |
| **admin** | All 50 permissions, created by `bootstrap-admin.ts`. |
| **inventory-clerk** | Inventory read/write/transfer, products, warehouses, locations. |
| **procurement-officer** | Procurement read/write, products, suppliers. |

Assignment rules: you cannot change your own role; you cannot assign a role whose permissions exceed
your own; `isSystem` cannot be changed via API. Deactivating a role (`isActive:false`) is the only
offboarding path — Firestore rules forbid hard-deleting roles.

---

## PART 2 — MASTER DATA (prerequisite operations)

| Operation | Route | Permission | Key guards |
|---|---|---|---|
| Create/edit category | Master Data › Categories | `categories:write` | `parentId`, if set, must exist and be active |
| Create/edit product | Master Data › Products | `products:write` | SKU auto-generated; code must be unique |
| Create/edit supplier | Master Data › Suppliers | `suppliers:write` | Code auto `SUP-`; phone validation |
| Create/edit customer | Master Data › Customers | `customers:write` | Code auto `CUS-`; **credit limit is optional — no limit means unlimited** |
| Create/edit warehouse | Master Data › Warehouses | `warehouses:write` | Carries `allowNegativeStock` override |
| Create location | Master Data › Locations | `locations:write` | **Requires a warehouse first**; code auto `LOC-` |

**Dependency:** Categories → Products. Warehouses → Locations. Products need a unit and are
scoped to a warehouse for stock.

---

## PART 3 — PROCUREMENT (the buy side)

### 3.1 The full chain

```
Purchase Requisition  ──submit──▶  submitted  ──approve──▶  approved
                                                                  │
                                              "Create PO" button ▼
                                                          Purchase Order (draft)
                                                                  │
                                              approve ──▶ approved ──send──▶ sent
                                                                          │
                                                       "Create GR"     ▼
                                                                    Goods Receipt (draft)
                                                                          │
                                        post ──▶ posted  ──▶ inventory + DR inventory / CR payables
                                                                          │
                                                       "Purchase return"  ▼
                                                                    Purchase Return ──post──▶ posted
                                                                          │
                                            "Supplier invoice" (Accounting)  ▼
                                                                    Supplier Invoice (draft)
                                                                          │
                                                    post ──▶ posted ──▶ reverses GR accrual
                                                                          │
                                                             "Payment" (Accounting)
                                                                          ▼
                                                                    Payment (draft) ──post──▶ posted
```

### 3.2 Purchase Requisition — `/procurement/requisitions`

| Step | Action |
|---|---|
| Create | **طلب شراء جديد** → Department (required) → add lines (product auto-fills code/name/unit/price) → quantity → Save |
| Submit | Row in `draft` → **إرسال** → confirm → `submitted`. **No longer editable** |
| Approve | Row in `submitted` → **موافقة** → `approved` + notification to requester |
| Reject | Row in `submitted` → **رفض** → type reason (required) → `rejected` |
| Cancel | Row in `draft`/`submitted` → **إلغاء** → `cancelled` |
| Convert | Row in `approved` → **إنشاء أمر شراء** → pick supplier → PO created in `draft` |

**Guards:**
- `Cannot approve your own requisition` / `Cannot reject your own requisition` (enforced in *both*
  service and Firestore rules)
- `Only draft requisitions can be submitted`
- `Only approved requisitions can be converted to PO`
- `Requisition already converted to a purchase order` — a double conversion is blocked, and a
  **cancelled PO does not re-open the door**
- `Only draft or submitted requisitions can be cancelled`

**Note:** the requisition's own status stays `approved` after conversion. The only trace is the
resulting PO number, shown as a read-only column.

### 3.3 Purchase Order — `/procurement/purchase-orders`

Lifecycle: `draft → approved → sent → partially_received → completed | cancelled`

| Step | Action | Guards |
|---|---|---|
| Create | **أمر شراء جديد** → supplier, optional requisition link, cost centre, warehouse, expected date, lines | `Purchase order must contain at least one line`; `subtotal/total does not match the line items` |
| Approve | **موافقة** | `Cannot approve your own purchase order` |
| Send | **إرسال** | `Only approved purchase orders can be sent` |
| Cancel | **إلغاء** | `Cannot cancel a completed or already cancelled purchase order` |

**Trap:** choosing a requisition inside the PO form is a **label only** — it does not copy the
lines. To carry PR lines over, use the **Create PO** button on the Requisitions page.

**`sent` is a bookkeeping flag.** No email is transmitted; it exists so goods receipts can be
created against the order.

### 3.4 Goods Receipt — `/procurement/goods-receipts`

**Create** (recommended from the PO page → **إنشاء استلام**, which preselects the PO):
**استلام جديد** → confirm PO → warehouse → lines with optional lot / serial / expiry → Save → `draft`

**Post** (**ترحيل**) — the operation that moves everything. Requires
`procurement:write` **+** `accounting:write` **+** `accounting:post`.

`draft → posted`, all atomic in one transaction:

1. **Stock levels** increased (or created) per line; `availableQuantity` recomputed
2. **Journal entry** `purchase_receipt` posted: `Dr Inventory / Cr Payables`
3. **Account balances** updated for the period
4. **Stock movements** — one `in` per line
5. **PO status** → `completed` if fully received, else `partially_received`
6. **Lots / serial numbers** created, `qualityStatus: 'pending'`
7. **Notification** to all `inventory:write` holders
8. **Auto incoming inspections** created where an Inspection Plan exists
9. **Audit** entry

**Guards at post:**

| Guard | Message |
|---|---|
| Quality hold | `لا يمكن ترحيل الاستلام: يوجد {n} تقرير عدم مطابقة مفتوح مرتبط بهذا الاستلام (...)` |
| Accounting | `Auto-posting is disabled...` / `Failed to post the accounting journal entry for this goods receipt.` |
| Over-receipt | `Over-receipt blocked for {name}: ordered {q}, already received {r}, incoming {i} exceeds allowed {a} (tolerance {t}%)` |
| Price mismatch | `Receipt price mismatch for {name}: received {r} per {unit}, but purchase order {poNumber} allows {e} per {unit}` |
| Not on PO | `Product {name} is not on purchase order {poNumber}` |
| Serial/lot | `Serial number {sn} already exists` · `Lot {lot} already belongs to another product or warehouse` |

> **Practical constraint:** over-receipt tolerance defaults to **0%** and is not exposed in the UI,
> so in practice **you cannot receive more than ordered**. And the GR unit price is prefilled from
> the *product master*, not the PO — if they differ you must retype it exactly.

**Put Away** (posted GR → **Put Away**): assigns received stock to bins.
`Put-away is only allowed for posted goods receipts` · `Bin {code} capacity exceeded` ·
`Bin {code} is not receivable` · `This line is already fully put away`.
Put-away does **not** touch stock levels or create a movement — stock already arrived at posting;
this only allocates it to locations.

**Cancel** (draft only): `Cannot cancel a posted goods receipt` — **there is no GR reversal**; a
posted receipt can only be corrected by a purchase return.

### 3.5 Purchase Return — from the posted GR

**إرجاع** → quantities → optional linked NCR → reason (required) → **إنشاء وترحيل الإرجاع**
(create and post together).

Guards: `Purchase returns can only be created against a posted goods receipt` ·
`A return reason is required` · `Return exceeds received quantity for {name}` ·
`Insufficient unreserved stock to return {name}` (reserved/quarantined/blocked stock **cannot** be
returned) · `Purchase return for lot-controlled product {name} must specify lotNumber`.

Effect: stock out, journal `purchase_return` at **loaded cost** (price + frozen landed share), and
if an NCR is linked and still has no disposition it is set to `return_to_supplier`.

### 3.6 Requisition/PO services with no screen

Short-close a PO, blanket/framework orders, RFQ + quote comparison + award, backorder view — all
implemented and rule-guarded, **no page calls them**.

---

## PART 4 — INVENTORY

### 4.1 The availability model — read this first

```
availableQuantity = quantity − reservedQuantity − quarantinedQuantity − blockedQuantity
```

| Concept | Meaning |
|---|---|
| `quantity` | on hand |
| `reservedQuantity` | committed to an order — outbound moves **may not** silently consume it |
| `quarantinedQuantity` | QA hold — reduces availability, on-hand unchanged |
| `blockedQuantity` | operational hold |

Enforced in Firestore rules as well as the app. Negative stock resolution order:
**warehouse override → global General Settings → default `false`**.

Errors: `Insufficient unreserved stock for product {name}: have {avail} available, need {n}` ·
`Stock quantity cannot be negative for product {name}`.

### 4.2 Operations

| Operation | Route | Permission | Notes |
|---|---|---|---|
| **Dashboard** | Inventory › Dashboard | `inventory:read` | Products, items, low stock, negative stock, due cycle counts, near-expiry lots (30 days) |
| **Stock levels** | Inventory › Stock Levels | `inventory:read` | Badge: نفّذ / منخفض / متوفر. Set minimum per **product + warehouse** |
| **Record movement** | Inventory › Movements | `inventory:write` | Manual in/out only. Type `in`/`out`, reference type + id. Out is auto-negated |
| **Transfers** | Inventory › Transfers | `inventory:write` + `inventory:transfer` | Warehouse-to-warehouse |
| **Adjustments** | Inventory › Adjustments | `inventory:write` | Stock correction |
| **Lots** | Inventory › Lots | `inventory:read` | Lot status: `active / quarantine / expired / recalled` |
| **Serial numbers** | Inventory › Serial Numbers | `inventory:read` | `in_stock / shipped / returned / scrapped / lost` |
| **Warehouse layout** | Inventory › Warehouse Layout | `inventory:read` | Zones and bins, capacity/occupancy |
| **Stocktakes** | Inventory › Stocktakes | `inventory:write` | create → **freeze** → **record counts** → **approve** (posts variances) → or cancel. ABC cycle counts by `cycleCountDays` A/B/C (30/90/180) |

> Low-stock filter is **client-side** because Firestore cannot express
> `quantity <= minimumStockLevel`. Dashboards state they compute over the latest 200 loaded rows.

---

## PART 5 — PRODUCTION

### 5.1 Setup order

```
Work Centers  →  Routings  →  BOMs  →  Production Orders
```

### 5.2 Work Centers & Routings

- **Work center**: name, description, capacity, cost per hour, overhead rate, setup time,
  efficiency. **Code is auto-generated and read-only.** No edit/disable button exists.
- **Routing**: 2-step wizard — basics (product, name, version, window, standard material/labor/
  overhead cost) then **steps** (name, work center, setup minutes, run minutes). Quantity per step
  is fixed at 1.
- **Activate** routing: `Routing is already active` · `Product already has an active routing for
  this plant/window`.

### 5.3 BOMs

| Step | Action | Guards |
|---|---|---|
| Create | **قائمة مواد جديدة** → product, name, version, window, component lines (product, qty, unit, unit cost, **waste %**) → `draft` | `BOM effectiveTo must be after effectiveFrom`; `A BOM must contain at least one component line`; duplicate components auto-merge |
| Activate | **تفعيل** | `Only draft BOMs can be activated`; `Product already has an active BOM for this plant/window` |
| Revise | **المراجعات** → new revision with reason | Copies current items as-is; approving a revision **rolls** version+items into the BOM and supersedes sibling revisions |
| Archive | **أرشفة** | `Cannot archive BOM "X" (version Y): N open production order(s) still reference it` |
| Cost sheet | **ورقة التكلفة** | read-only; recomputes from current product prices and flags drift |

> **There is no edit button for a BOM.** Changes are made exclusively through an approved revision.

### 5.4 Production Orders — `/production/orders`

```
pending ──approve──▶ approved ──start──▶ processing ──complete──▶ partially_completed ──complete──▶ completed
    └──────────────── cancel ───────────────┴────────── cancel ──────────┘
                            └── short close ──▶ completed
```

| Step | Action | Guards |
|---|---|---|
| Create | **أمر إنتاج جديد** → product, BOM (filtered to **active** BOMs), quantity, receiving warehouse | `BOM not found: {id}. Create and activate a BOM before raising a production order.`; `BOM "X" (vY) is {status}, not active.`; material-readiness preview is **advisory only** |
| Approve | **موافقة** | `Cannot approve your own production order` |
| Start | **بدء** | `Only approved orders can be started` |
| Complete | **إكمال** → produced qty, FG warehouse, scrap qty + reason, rework | see below |
| Short close | **إغلاق مبكر** + reason | `A short-close reason is required`; warns about stranded WIP |
| Cancel | **إلغاء** | `Cannot cancel production order {PO}: it has already consumed materials and received output...` |

**Completion requires:** `production:write` + `inventory:write` + `accounting:write` +
`accounting:post`.

Consumption basis = `(produced + scrap) × bomQty × (1 + waste%)`.

Guards: `Over-production blocked: order {PO} calls for {Q}, already produced {P}, incoming {I}` ·
`Insufficient available stock for {component}: have {A} available, need {R}` ·
`Material costing failed for order {PO} — completion aborted so FG is not received at cost 0` ·
`Production order has production cost booked with no finished output — its WIP would be stranded`.

**Five journal entries posted atomically (F1–F5):**

| # | Entry | Dr / Cr |
|---|---|---|
| F1 | Material issue | Dr WIP / Cr Inventory |
| F2 | Labor absorption | Dr WIP / Cr Labor Clearing |
| F3 | Overhead absorption | Dr WIP / Cr Mfg Overhead |
| F4 | Finished goods receipt | Dr FG Inventory / Cr WIP |
| F5 | Production variance | Dr/Cr Production Variance vs FG |

F2/F3 need a routing. F5 needs standard costs **and** a non-zero deviation.

> **Partial completion** re-costs on the full cumulative basis and subtracts what is already
> booked, so it does not double-book. But material is *physically* consumed cumulatively — on
> multi-completion orders, review the variance manually.

> **Production stages have no UI buttons.** Stages are created from the routing, advanced
> automatically, and completed/skipped internally. Only the read-only stage table is shown.

---

## PART 6 — QUALITY

### 6.1 Inspections — `/quality/inspections`

Lifecycle: `scheduled → in_progress → completed | cancelled`
Result quantities: `passedQuantity` / `failedQuantity` / `holdQuantity`.

| Step | Action |
|---|---|
| Create | **فحص جديد** → type (incoming / in-process / final / periodic / customer return), reference type + id, product, lot/serial, inspector, scheduled date, inspected qty |
| Start | **بدء** → `in_progress` |
| Complete | **ناجح** (all inspected qty → passed) or **راسب** (→ failed) |
| Cancel | **إلغاء** from `scheduled`/`in_progress` |

**The inspection drives inventory automatically:**

| Result | Automatic effect |
|---|---|
| **pass** | releases the quality hold — reduces `quarantinedQuantity` |
| **fail** | auto-quarantines the lot + **creates an NCR automatically** (`severity: 'major'`) |
| **conditional** | same chain at `severity: 'minor'` + hold (service supports it; **no UI button**) |

> **Inspection Plans have no screen.** Plans cannot be created from the UI. If the collection is
> empty, no auto incoming-inspection is generated at goods-receipt posting and the quality hold is
> not applied. This is a real gap worth knowing.

### 6.2 NCR — `/quality/ncrs`

```
open ──▶ investigating ──▶ corrective_action ──▶ closed
  └─▶ containment ──▶ corrective_action          (verified also reachable)
  └──────────── cancelled (from any non-terminal state) ────────
```

| Step | Action | Notes |
|---|---|---|
| Create | **تقرير جديد** → title, description, severity (critical/major/minor), source, product, lot/serial, **production order** and/or **goods receipt**, customer, affected qty, reporter |
| Investigate | **تحقيق** → root cause + category + assignee + due date | Available from `open` only — not from `containment` |
| Disposition | **إجراء** → use-as-is / rework / scrap / return to supplier / waive | → `corrective_action` |
| Close | **إغلاق** | from `corrective_action` or `verified` |
| Create CAPA | **إنشاء CAPA** | deep-links to the CAPA form pre-filled |

Guards: `Illegal NCR transition from {a} to {b}`.

**How an NCR blocks other modules — the important cross-links:**

| Link | Effect |
|---|---|
| NCR → **Goods Receipt** | `postGoodsReceipt` **refuses to post** while any open NCR is linked: `لا يمكن ترحيل الاستلام: يوجد {n} تقرير عدم مطابقة مفتوح...` |
| NCR → **Delivery** | `completeDelivery` is blocked only when disposition is `scrap`/`return_to_supplier`, or severity is `critical` with no disposition |
| NCR → **Purchase return** | can be linked; the return sets the NCR disposition to `return_to_supplier` if unset |
| NCR → **Production order** | visible from the order detail page via `?productionOrderId=` |

**`verified` still counts as open** (it still blocks goods-receipt posting).

### 6.3 CAPAs — `/quality/capas`

```
open → investigating → action_planned → implementing → verifying → effective → closed
                                                          └─(ineffective)─▶ open
```

Create (**إجراء جديد**) with at least one action line; each action has owner + due date + description.
Complete actions individually (**إكمال**) — when **all** are done the CAPA auto-advances to
`verifying`. Then **التحقق من الفعالية** → effective / partially effective / ineffective
(ineffective returns it to `open`). Then **إغلاق**.

> **UI gap:** the transitions to `investigating`, `action_planned` and `implementing` have **no
> buttons**, but action completion is only allowed from `action_planned` or `implementing`. A CAPA
> created in the UI therefore cannot be advanced to a completable state without a data change.

### 6.4 Quality dashboard

Open NCRs · critical NCRs · open CAPAs · overdue CAPAs · pending inspections · scheduled this week ·
first-pass yield (last 100 completed) · NCR trend (6 months).

---

## PART 7 — SALES

### 7.1 The chain

```
Quotation (draft) ──approve──▶ approved ──convert──▶ Sales Order (pending)
                                                              │
                                                        confirm (credit limit + reserve stock)
                                                              ▼
                                                          approved
                                                              │
                                        create Delivery ──▶ pending (+ Pick List draft)
                                                              │
                                        pick lines ──▶ picking ──pack──▶ packed
                                                              │
                                                         ship ──▶ shipped
                                                              │
                            complete (4 perms) ──▶ completed ── sales_delivery JE + stock out
                                                              │
                                                 Sales Order → partially_delivered | completed
                                                              │
                                          Customer Invoice (Accounting) ──post──▶ posted
```

### 7.2 Quotations — `/sales/quotations`

Create (**+ عرض سعر جديد**) → approve (**اعتماد**, `sales:approve`) → convert (**تحويل لأمر**).
Lifecycle: `draft → approved → converted`.

> **Price list enforcement:** if the entered unit price differs from the active customer price list
> by more than 0.005, the form **requires** an override reason:
> `Price list mismatch on quotation line {n} ... Provide a price list override reason.`

> **There is no direct "create sales order" button.** Sales orders are created **only** by
> converting an approved quotation. The Orders page is intentionally empty until then.

No email send, no reject, and no cancel for quotations exist in the service or UI.

### 7.3 Sales Orders — `/sales/orders`

| Step | Action | Guards |
|---|---|---|
| Confirm | **تأكيد** (`sales:approve`) | `Only pending sales orders can be confirmed`; `Sales order must have a warehouse to reserve stock`; **credit limit** check |
| Cancel | **إلغاء** | `Cannot cancel a completed or already cancelled sales order` — releases all reservations |
| Short close | **إغلاق مختصر** + reason | `A short-close reason is required`; releases remaining reservations; afterwards no further deliveries |

**Confirmation reserves stock in the same transaction** — `reservedQuantity` is incremented and
`availableQuantity` recomputed. Reservations are **owned by the order** via a deterministic
`salesOrderReservationId`, so two orders cannot share one reservation.

### 7.4 Deliveries & pick lists

**Create** (from the Orders page only) — dialog shows the credit panel and cumulative-quantity
warnings. Produces a Delivery (`DEL-`) **and** a Pick List (`PCK-`) in `draft`.

**Pick** (pick list page) — per line: quantity, bin, **lot (FEFO ordered)**, serial.
`Pick exceeds available quantity for lot {X}` · `A lot must be selected for lot-controlled product {X}`.
**Picking does not decrement stock** — it accumulates on paper only. The real decrement happens
once at delivery completion, which prevents double-counting.

**Pack** (**تأكيد التغليف**) — short-picking is allowed and recorded.

**Ship** (**شحن**) — carrier + tracking number. **No stock movement, no reservation release.**

**Complete** (**إتمام**) — requires `sales:write` + `inventory:write` + `accounting:write` +
`accounting:post`. Atomically:
`sales_delivery` journal (Dr Receivables / Cr Revenue + VAT; Dr COGS / Cr Inventory) + account
balances + stock decrement + reservation consumed + lots/serials updated + stock `out` movement +
delivery `completed` + pick list `completed` + **sales order auto-advances** to
`partially_delivered` or `completed` + audit + toast.

Guards: `Pick list {PCK} must be packed before completing delivery` ·
`Insufficient stock for {X} in warehouse {Y}: have {A}, need {B}. Receive stock, reduce the
delivery, or enable negative-stock for this warehouse in Settings → Warehouses.` ·
`Sales order was short-closed; this delivery can no longer be completed` ·
NCR gate (see §6.2).

> **A shipped delivery still consumes its reservation**, and there is no cancel-after-ship for
> owner-held stock.

### 7.5 Sales returns

From a `completed` delivery → **إرجاع** → quantities, optional NCR link, reason →
**إنشاء وترحيل الإرجاع** (create + post together).

Creates a `customer_return` inspection automatically with the full quantity on **quality hold**.
Posting: Dr Revenue + VAT / Cr Receivables; Cr Inventory / Dr COGS; reduces the linked customer
invoice balance.

### 7.6 Credit limit — enforced in three places

`exposure.total = open AR + open undelivered orders`. Equality is allowed. A customer with no
numeric limit is unlimited. An override reason is **recorded as `CREDIT_OVERRIDE` in the audit trail**
— it is never silent.

### 7.7 Delivery → Invoice

1. `completeDelivery` posts the `sales_delivery` entry (revenue + AR + COGS + inventory).
2. Go to **Accounting › Customer Invoices** → **إضافة فاتورة عملاء** → pick a completed delivery.
3. Lines and tax are **copied from the delivery and cannot be edited**.
4. **ترحيل** reuses the delivery's journal entry — no second entry is created.

`Delivery already invoiced` · `Invoice tax {X} does not match delivery VAT {Y}`.

> There is no "create invoice" button on the delivery page — the user must navigate manually.

### 7.8 Price lists — `/sales/price-lists`

Customer-specific or default (`*`), per product, with effective-from/to windows. Resolution:
customer-specific first, then default; ties broken by the newest `effectiveFrom`.

---

## PART 8 — ACCOUNTING

### 8.1 Chart of Accounts

Group/leaf with `allowPosting`. **Groups cannot post; leaves are the only accounts that may carry
balances.** The hierarchy is the explicit `parentId` edge — a child's code does **not** have to
start with its parent's code (e.g. `1110` under `1100`, `4100` under `4000`).

Retained guards: parent must exist · child `accountType` must match parent · no self-parenting ·
no cycles · groups cannot post · top-level must be a group · duplicate codes rejected.

### 8.2 Fiscal Periods

Lifecycle: `open → closed → locked` (and `closed → open`).

`closePeriod` posts a closing journal entry (needs `defaultRetainedEarningsAccountId`), then
`lock` is terminal. Reopening exists in the service but **has no UI button**.

The period is checked **twice** — before the transaction and again inside it:
`Fiscal period {X} was just closed/locked (status: {Y}) — posting aborted.`

### 8.3 Accounting Settings

Currency, fiscal-year start month, auto-posting toggle, and the 20 `default*AccountId` fields.
Every reference must resolve to an **active, allowPosting, non-group** account — enforced by
Firestore rules, so a dangling reference makes the settings screen unsaveable.

Two fields are unset in the current environment: `defaultAccumulatedDepreciationAccountId` and
`defaultExchangeGainLossAccountId`. **Neither blocks core operation** — depreciation and disposal
posting silently skip (`return null`), and FX revaluation throws only if that optional workflow is
explicitly invoked.

### 8.4 Supplier Invoices — `/accounting/supplier-invoices`

`draft → matched → posted | cancelled`

Posting **reverses the goods-receipt accrual** and posts the invoice journal atomically.
Guards: `Goods receipts not found for this invoice` · `Invoice must be matched to goods receipts
before posting` · `Supplier not found` · `Only draft supplier invoices can be posted` ·
`Auto-posting is disabled...`.

### 8.5 Customer Invoices — `/accounting/customer-invoices`

`draft → posted → partially_paid → paid` (plus `cancelled`).
Linked to a completed delivery — lines/tax copied and locked. Credit limit re-checked at posting.

### 8.6 Payments — `/accounting/payments`

Create (`draft`) → **allocate** to one or more invoices → **post** → `posted` → optionally
**reverse** or **clear**.

Posting: journal (Dr Cash/Bank, Cr AP/AR) + **every allocated invoice's** `paidAmount`, `balance`
and status updated **in the same transaction**. Reversal is atomic and restores invoice balances.

`Invoice not found: {id}` · `Cannot apply payment to cancelled invoice` · `Cannot reverse a
payment that is not posted` · `Payment must have an allocated amount`.

### 8.7 Journal Entries — `/accounting/journal-entries`

View posted entries and their details, and **reverse** a posted entry (creates a mirrored
reversing entry; the original is marked `reversed`).

> **There is no manual journal-entry form.** `createDraft`/`updateDraft` exist in the service but
> are reached only by auto-posting and period closing. Every other journal entry in the system is
> machine-generated.

Guards: `Journal entry must balance: total debit must equal total credit` ·
`Account {code} - {name} is not a posting account` · `Only draft entries can be posted` ·
`Only posted entries can be reversed` · `Entry already reversed` · `No open fiscal period for reversal`.

### 8.8 Credit Notes

Supplier-side and customer-side, each posting the matching reversal entry.

### 8.9 Financial Masters — `/accounting/masters`

Tax codes (VAT/GST/Sales Tax/Withholding) · Cost centres · FX rates.
Price lists live under **Sales**, not here. Bank statements have **no service and no page**.

### 8.10 Reports — `/accounting/reports`

| Report | Parameter |
|---|---|
| General ledger | from/to (+ cost centre) |
| Trial balance | from/to |
| Income statement | from/to |
| Balance sheet | as-of |
| Cash flow | from/to |
| AR aging / AP aging | as-of |
| Inventory valuation | — |
| VAT summary | from/to |
| Dunning / collections follow-up | as-of |
| FX exposure | as-of |

All read **posted entries only** and classify by account **metadata**, not by code prefix. Export
needs `reports:export`. The company letterhead comes from General Settings.

---

## PART 9 — ASSETS & MAINTENANCE

| Operation | Route | Key notes |
|---|---|---|
| Asset register | Assets › List | Code auto `AST-`. Fields: category, serial, maker, model, priority, location, purchase cost, useful life, salvage value, method, **linked accounting account** |
| Asset status | Assets › List | **صيانة** (preventive) / **عطل** (breakdown) / **استعادة** (restore) / **إصلاح** (repair). No edit after creation |
| Maintenance plans | Assets › Maintenance Plans | Recurrence daily→annual **or hours-based**; task list; **Generate work order** and **check due & generate** (idempotent per cycle) |
| Work orders | Assets › Work Orders | `scheduled → in_progress → completed | cancelled`. Start flips the asset to `maintenance`/`breakdown`; complete returns it to `active` and **consumes spare parts** |
| Spare parts | Assets › Spare Parts | Code auto `SP-`. No edit/receive — consumption happens only through work-order completion |
| Depreciation | Assets › Depreciation | Period auto-computed `YYYY-MM`. **Post** → journal Dr Depreciation Expense / Cr Accumulated Depreciation per asset. **Reverse** → mirrored entry and release of the period flag |

Guards: `Cannot complete a work order you created` · `Depreciation for period {YYYY-MM} has already
been posted` · `Asset cost changed since depreciation run {id} was created` ·
`Reversal would make accumulated depreciation negative` · `Insufficient stock for spare part {X}`.

> **Not reachable from the UI:** asset capitalization and asset retirement/disposal both exist in
> `AssetService` with full journal logic but **no button**. Also missing: the hours-based operating
> counter increment, so `hours_based` maintenance plans cannot advance on their own.

Maintenance KPIs: availability %, MTBF, MTTR, preventive %, monthly cost. "Overdue" = scheduled
past its date **or** in-progress past its start date.

---

## PART 10 — USERS, ROLES, SETTINGS, DOCUMENTS, REPORTS

| Area | Route | Operations | Notes |
|---|---|---|---|
| Users | `/users` | create (via API → creates Firebase Auth user + doc + `roleId` claim), edit name/phone, change role, toggle active, soft delete | Role change is a separate call. You cannot change your own role, nor assign a role exceeding your own permissions |
| Roles | `/roles` | create, edit name/description/permissions, **deactivate** ("delete") | `isSystem` immutable. Hard delete forbidden by rules. Reactivate has no button |
| Audit logs | `/audit-logs` | read-only list + filters + detail drawer | `audit:read` |
| Profile | `/settings/profile` | edit display name + phone | shows email, role, created date |
| Password | `/settings/password` | change password | |
| Notifications | `/settings/notifications` | list, mark read, mark all read | |
| General settings | `/settings/general` | company name/English/tax ID, default warehouse, contact, address, **allow negative stock**, expiry alert days, ABC cycle-count days | `allowNegativeStock` and `defaultWarehouseId` are operationally significant |
| Documents | `/documents` | upload, view, download, delete | Module, reference type + reference. **Sign / approve-for-release / set-retention exist in the service with no buttons** |
| Reports | `/reports` | Overview, Inventory, Production, Quality, Procurement, Accounting tabs + CSV export | Tabs are permission-gated; unauthorised tabs are disabled with `لا تملك صلاحية قراءة هذا التقرير` |

---

## PART 11 — OPERATION DEPENDENCY MAP

| This operation | Requires these to exist / be true |
|---|---|
| Any product | A category (optional) + unit |
| Any location | A warehouse |
| Any stock level | Product + warehouse |
| Purchase order | A supplier |
| Goods receipt | A **sent** purchase order |
| Posting a goods receipt | Inventory + Payables accounts, open period, **no open NCR**, stock movement schema valid |
| Purchase return | A **posted** goods receipt; for lot products, the lot number |
| Supplier invoice | A posted goods receipt (matching) |
| Payment allocation | An open supplier or customer invoice |
| Production order | An **active** BOM for the product |
| Production completion | WIP + Inventory accounts; WIP/Overhead/FG/Variance if a routing with standard costs exists; enough available component stock; no over-production |
| Sales order | An **approved** quotation; a warehouse |
| Delivery | An **approved** sales order; enough stock; credit headroom |
| Delivery completion | **4 permissions**; a **packed** pick list; stock available; no blocking NCR; Receivables/Revenue/COGS/Inventory (+ VAT Payable) accounts; open period |
| Customer invoice | A **completed** delivery |
| Depreciation posting | Depreciation Expense + Accumulated Depreciation accounts; open period; unchanged asset costs since the run was created |
| Work order completion | An **in-progress** work order; a different creator; spare-part stock |
| Period close | All transactions posted; Retained Earnings account set |
| Any report | Posted journal entries only — no open period required |

---

## PART 12 — CAPABILITIES WITH NO USER SCREEN

Implemented, rule-guarded, but **unreachable**. Listed so the manual does not promise them.

| Capability | Where |
|---|---|
| **Inspection Plans CRUD** | `InspectionPlanService` — no page. Blocks automatic incoming inspection + quality hold unless seeded directly |
| **Asset capitalize / retire / dispose** | `AssetService` — no button |
| **Manual journal entry create/edit** | `JournalService` — no form |
| **Fiscal period reopen** | `FiscalPeriodService` — no button |
| **Role reactivation** | `RolesService` — no button |
| **Document sign / approve / set retention** | `DocumentService` — no buttons |
| **Bank statements** | types + collection constants only — no service, no page |
| **Blanket orders, RFQ, supplier prices, scorecards** | `ProcurementService`, `SupplierPriceService` — no pages |
| **PO short-close, backorder view** | service only |
| **Production stage start/complete/fail/skip** | service + hooks, no buttons |
| **Purchase/sales return cancel** | service only |
| **Pick list cancel** | service only |
| **Asset / spare-part edit, hours increment** | service only |
| **Landed-cost entry on a goods receipt** | service + type, but the GR form has no fields |
| **Landed-cost entry on a goods receipt** | service + type, but the GR form has no fields |

---

## PART 13 — NOTABLE UI GAPS (verified, for the backlog)

1. **Inspection Plans have no screen** — the entire automatic incoming-inspection + quality-hold
   chain is inert without a direct data insert.
2. **CAPAs cannot be advanced** — no buttons for `investigating`/`action_planned`/`implementing`,
   but action completion requires one of those states. A UI-created CAPA is effectively stuck.
3. **NCR `containment` → `investigating`** is not an allowed transition, and nothing sets
   `containment`, so that branch is dead.
4. **No conditional-pass button** on inspections, though the service supports it and uses it to
   auto-create minor NCRs.
5. **Over-receipt tolerance is 0 and not configurable** in the UI.
6. **Landed costs cannot be entered** on a goods receipt.
7. **BOMs, routings, work centres, assets, spare parts have no edit** — only create.
8. **No "create invoice from delivery"** button.
9. Several untranslated English labels remain (`Cost Center`, `More details`).

---

## PART 14 — REFERENCE

### Document numbering

`PR` requisition · `PO` purchase order **and** production order (shared counter) · `GR` goods
receipt · `PRT` purchase return · `SO` sales order · `DEL` delivery · `PCK` pick list · `SRT` sales
return · `QTE` quotation · `WO` work order · `MP` maintenance plan · `IP` inspection plan ·
`QI` inspection · `NCR` · `CAPA` · `JE` journal entry · `SI` supplier invoice · `CIN` customer
invoice · `PY` payment · `CN` credit note · `DR` depreciation run · `MRP` · `FV` FX revaluation ·
`AST` asset · `SP` spare part · `LOC` location · `SUP`/`CUS`/`PRD` master data.

### Inventory reservations

`active → consumed | released`. Owned by a sales order via a deterministic id, so two orders
cannot share a reservation. Released on: order cancel (`cancelled`), short close
(`short_closed`), delivery complete (`delivered`).

### Lot and serial status

- Lot: `active / quarantine / expired / recalled`
- Serial: `in_stock / shipped / returned / scrapped / lost`
- Quality: `pending / passed / failed / conditional`
