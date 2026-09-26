# Firestore Index Strategy

## `firestore.indexes.json` is a wish list, not the ground truth

**`firestore.indexes.json` declares 182 composite indexes. The live project
`elhamd-erp-b755a` has 151 deployed.** The gap is not academic: an index that
exists only in the file is invisible to Firestore, and a query that needs it
fails at runtime with `FAILED_PRECONDITION` — which for a reference dropdown
means an **empty list and no visible error**, because a failed read is an empty
result as far as the UI is concerned.

Deploy the wish list (this is the exact command; it is safe to re-run):

```
firebase deploy --only firestore:indexes --project elhamd-erp-b755a
```

Then refresh the committed snapshot of what is actually live, and commit it:

```
firebase firestore:indexes --project elhamd-erp-b755a \
  | node scripts/snapshot-deployed-indexes.mjs
```

`scripts/deployed-indexes.snapshot.json` is the guard's ground truth. New indexes
take time to build; confirm they report `READY` in the Firebase console
(Indexes tab) before relying on them.

### The failure this document previously got wrong

Every master-data reference picker (supplier, customer, warehouse, location,
product, category) read:

```ts
where('deletedAt', '==', null), where('isActive', '==', true), orderBy('name')
```

That needs an `(isActive, deletedAt, name)` composite. `firestore.indexes.json`
declared it; the live project never had it. The reads failed and **every one of
those dropdowns rendered empty in production** while the source, the index file
and CI were all green. `cost_centers` was worse: the declared
`(isActive, name)` composite was never deployed either, and the collection has
**no** deployed composite at all.

### Master-data pickers read `(deletedAt, name)`, never `(isActive, …)`

The fix is in code, so the app no longer depends on a deploy:

| Collection | Before (broken) | After (deployed / automatic) |
|---|---|---|
| `categories` | `deletedAt==null, isActive==true, orderBy(name)` → needs `(isActive,deletedAt,name)` **NOT deployed** | `deletedAt==null [+name range], orderBy(name)` → `(deletedAt,name)` **deployed** |
| `suppliers` | same → **NOT deployed** | `(deletedAt,name)` **deployed** |
| `customers` | same → **NOT deployed** | `(deletedAt,name)` **deployed** |
| `warehouses` | same → **NOT deployed** | `(deletedAt,name)` **deployed** |
| `locations` | same → **NOT deployed** | `(deletedAt,name)` **deployed**; `(deletedAt,warehouseId,name)` for the warehouse-scoped list |
| `products` | same (+ optional `categoryId`) → **NOT deployed** | `(deletedAt,name)` and `(deletedAt,categoryId,name)` **deployed** |
| `cost_centers` | `isActive==true, orderBy(name)` → needs `(isActive,name)` **NOT deployed** | single-field `name` orderBy / range → **automatic index, no deploy** |
| `users` (employee picker) | `deletedAt==null, isActive==true, orderBy(displayName)` → **NOT deployed** | `deletedAt==null, orderBy(displayName)` → `(deletedAt,displayName)` **deployed** |
| `users` (identity lookup) | `firebaseUid==, deletedAt==null, orderBy(displayName)` → **NOT deployed** | `firebaseUid==` only → **automatic index** |
| `maintenance_work_orders` (due-plan pre-filter) | `maintenancePlanId==, status in […]` → **NOT deployed** | `maintenancePlanId==` + browser-side status test → **automatic index** |

The shape, the cap and the row filter are declared once, in
`src/services/referencePicker.ts`, and every picker service reuses it
(`MasterDataService.listForPicker`, inherited by categories/suppliers/customers/
warehouses/locations/products; `CostCenterService.listForPicker` for the
`name`-only shape).

**Why `isActive` is filtered in the browser.** `isActive` is an optional legacy
field: rows created before it existed carry no value and must stay selectable.
The only server-side test that keeps them is `isActive != false`, and `!=` is a
range operator — pairing it with `orderBy(name)` needs yet another composite, and
`== true` drops the legacy rows. So the read fetches the page and drops
`isActive === false` in one place.

**A selected value must still render its label.** A picker read is capped and
search-scoped, so the entity a form holds can sit outside the loaded options — and
a `SelectField` whose `options` lack the current value renders the placeholder,
which reads as "nothing selected" and silently drops the value on the next save.
`useSelectedReferences` fetches those rows by id (a single-document read, served
by the collection's default index) and `ensureOption` merges them in.

## Index Requirements


Indexes derived from query analysis across all services. Each index enables a specific query pattern.

---

### System Collections

#### `users`

| Index | Fields | Sort | Reason |
|-------|--------|------|--------|
| 1 | `firebaseUid` | Asc | AuthService.getCurrentUser — look up user by Firebase UID |
| 2 | `roleId` + `isActive` | Asc | Filter users by role and active status |

#### `audit_logs`

| Index | Fields | Sort | Reason |
|-------|--------|------|--------|
| 3 | `resource` Asc + `resourceId` Asc + `timestamp` Desc | Composite | AuditService.getByResource — logs for a specific record |
| 4 | `userId` Asc + `timestamp` Desc | Composite | AuditService.getByUser — logs by user |
| 5 | `timestamp` Desc | Single | AuditService.getRecent — latest logs feed |

#### `notifications`

| Index | Fields | Sort | Reason |
|-------|--------|------|--------|
| 6 | `userId` Asc + `createdAt` Desc | Composite | NotificationService.getByUser — user's notifications |
| 7 | `userId` Asc + `isRead` Asc | Composite | NotificationService.getUnreadCount — count unread |
| 8 | `userId` Asc + `isRead` Asc + `createdAt` Desc | Composite | NotificationService.markAllAsRead — query unread notifications |

#### `documents`

| Index | Fields | Sort | Reason |
|-------|--------|------|--------|
| 9 | `deletedAt` Asc + `name` Asc | Composite | DocumentsPage.listActive — the bounded, permission-gated document list (`where(deletedAt == null)` + `orderBy(name)`) |

A `referenceType` + `referenceId` index used to be declared here for
`DocumentService.getByReference`. That method had no callers and was removed, so
the index went with it: an index nobody queries only costs writes.

#### `cost_centers`

**No composite index is required, and none is deployed.**

The cost-centre/department dropdown is served by a single-field `name`
orderBy / range (`CostCenterService.listForPicker`). Firestore's automatic
single-field index covers that, so the read needs no composite at all and no
deploy.

An earlier version of this document claimed `isActive ASC + name ASC` covered
`useCostCenterList`. That was wrong twice over: the composite was declared in
`firestore.indexes.json` but never deployed to `elhamd-erp-b755a` (which has
**zero** `cost_centers` indexes), so the read failed at runtime with
`FAILED_PRECONDITION` and every cost-centre dropdown rendered empty. See
[Wish list vs deployed](#firestoreindexesjson-is-a-wish-list-not-the-ground-truth).


#### `role_permission_index`

No composite index is declared, and none is needed: the only read is
`RolePermissionIndexService.getPermissionIndex()` — an unfiltered
`getDocs(collection(...))` of a single collection, served by Firestore's
automatic single-field index. The collection is keyed by roleId (the document
id), so targeting reads it whole (tens of rows) rather than querying it, and a
`where` on `permissions` (an array) is deliberately never issued: an
array-membership filter would need a composite index and would still scan the
whole collection. Filters, if ever needed, must be added here together with the
matching entry in `firestore.indexes.json` and re-checked with
`node scripts/check-indexes.mjs`.

---

### Master Data Collections

Every master-data collection below is a **reference picker** (supplier,
customer, warehouse, location, product, category) plus a list page. All of them
read the same shape, and all of them are covered by the **deployed**
`(deletedAt ASC, name ASC)` composite:

```
where('deletedAt', '==', null)            [+ where('name','>=',t), where('name','<=',t+'')]
orderBy('name')
```

Deployed: `categories`, `suppliers`, `customers`, `warehouses`, `locations`,
`products`. `products` additionally has `(deletedAt, categoryId, name)` and
`(deletedAt, code)` deployed for the category-scoped list and the code search.

The `isActive` test is a **browser-side drop** (`isActive !== false`), never a
`where()` clause: see
[Master-data pickers read `(deletedAt, name)`, never `(isActive, …)`](#master-data-pickers-read-deletedat-name-never-isactive-).
`isActive` alone is still a valid single-field automatic index for a
non-picker filter.

#### `products`

| Index | Fields | Sort | Reason |
|-------|--------|------|--------|
| 10 | `categoryId` Asc + `isActive` Asc | Composite | InventoryService.getProductsByCategory — active products in category (deployed as part of the product set below) |
| 11 | `code` Asc | Single | Lookup by product code — deployed as `(deletedAt, code)` |
| 12 | `isActive` Asc | Single | Filter active/inactive products (automatic single-field index) |
| 12a | `deletedAt` Asc + `name` Asc | Composite | **DEPLOYED** — the product reference picker and list page |
| 12b | `deletedAt` Asc + `categoryId` Asc + `name` Asc | Composite | **DEPLOYED** — ProductsService.listActive with a category filter |

#### `categories`

| Index | Fields | Sort | Reason |
|-------|--------|------|--------|
| 13 | `parentId` Asc | Single | Lookup child categories |
| 13a | `deletedAt` Asc + `name` Asc | Composite | **DEPLOYED** — the category reference picker |

#### `suppliers`

| Index | Fields | Sort | Reason |
|-------|--------|------|--------|
| 14 | `isActive` Asc | Single | ProcurementService.getSuppliersByStatus |
| 14a | `deletedAt` Asc + `name` Asc | Composite | **DEPLOYED** — the supplier reference picker (PO create, GR create) |

#### `customers`

| Index | Fields | Sort | Reason |
|-------|--------|------|--------|

|-------|--------|------|--------|
| 15 | `isActive` Asc | Single | SalesService.getCustomersByStatus |

---

### Inventory Collections

#### `stock_levels`

| Index | Fields | Sort | Reason |
|-------|--------|------|--------|
| 16 | `productId` Asc | Single | Lookup stock for a product |
| 17 | `warehouseId` Asc | Single | InventoryService.getStockByWarehouse |
| 18 | `quantity` Asc | Single | getLowStockProducts — find items below reorder point |

#### `stock_movements`

| Index | Fields | Sort | Reason |
|-------|--------|------|--------|
| 19 | `productId` Asc + `createdAt` Desc | Composite | InventoryService.getMovementsByProduct |
| 20 | `referenceType` Asc + `referenceId` Asc | Composite | Lookup movements by source transaction |

#### `stock_transfers`

| Index | Fields | Sort | Reason |
|-------|--------|------|--------|
| 21 | `status` Asc | Single | Filter by transfer status |
| 22 | `fromWarehouseId` Asc | Single | Outgoing transfers by warehouse |
| 23 | `toWarehouseId` Asc | Single | Incoming transfers by warehouse |

---

### Procurement Collections

#### `purchase_requisitions`

| Index | Fields | Sort | Reason |
|-------|--------|------|--------|
| 24 | `status` Asc | Single | ProcurementService.getRequisitionsByStatus |
| 25 | `requestedBy` Asc | Single | User's own requisitions |
| 26 | `department` Asc | Single | Filter by department |

#### `purchase_orders`

| Index | Fields | Sort | Reason |
|-------|--------|------|--------|
| 27 | `status` Asc | Single | ProcurementService.getPurchaseOrdersByStatus |
| 28 | `supplierId` Asc | Single | POs by supplier |
| 29 | `supplierId` Asc + `status` Asc | Composite | Supplier-specific PO status view |

#### `goods_receipts`

| Index | Fields | Sort | Reason |
|-------|--------|------|--------|
| 30 | `purchaseOrderId` Asc | Single | GR by purchase order — invoice matching |
| 31 | `status` Asc | Single | Pending/completed receipts |

---

### Production Collections

#### `boms`

| Index | Fields | Sort | Reason |
|-------|--------|------|--------|
| 32 | `productId` Asc | Single | ProductionService.getBomsByProduct |
| 33 | `status` Asc | Single | ProductionService.getActiveBoms |
| 34 | `productId` Asc + `status` Asc | Composite | Active BOMs for a specific product |

#### `production_orders`

| Index | Fields | Sort | Reason |
|-------|--------|------|--------|
| 35 | `status` Asc | Single | ProductionService.getOrdersByStatus |
| 36 | `productId` Asc | Single | ProductionService.getOrdersByProduct |
| 37 | `productId` Asc + `status` Asc | Composite | Orders for a product by status |
| 38 | `assignedTo` Asc | Single | Orders assigned to a specific supervisor |

---

### Sales Collections

#### `quotations`

| Index | Fields | Sort | Reason |
|-------|--------|------|--------|
| 39 | `status` Asc | Single | SalesService.getQuotationsByStatus |
| 40 | `customerId` Asc | Single | Quotations for a customer |
| 41 | `createdBy` Asc | Single | Quotations created by user |

#### `sales_orders`

| Index | Fields | Sort | Reason |
|-------|--------|------|--------|
| 42 | `status` Asc | Single | SalesService.getOrdersByStatus |
| 43 | `customerId` Asc | Single | SalesService.getOrdersByCustomer |
| 44 | `customerId` Asc + `status` Asc | Composite | Customer-specific order status view |
| 45 | `quotationId` Asc | Single | Order lookup from quotation conversion |

#### `deliveries`

| Index | Fields | Sort | Reason |
|-------|--------|------|--------|
| 46 | `status` Asc | Single | Filter by delivery status |
| 47 | `salesOrderId` Asc | Single | Delivery by source order |
| 48 | `customerId` Asc | Single | Deliveries to a customer |

---

## Index Summary

`firestore.indexes.json` declares **182** composite indexes across 57 collection
groups. That is the **wish list**. The live project `elhamd-erp-b755a` has
**151** deployed — see
[`scripts/deployed-indexes.snapshot.json`](../scripts/deployed-indexes.snapshot.json)
for the authoritative captured list.

```bash
# declared
node -e "console.log(require('./firestore.indexes.json').indexes.length)"

# deployed (refresh the committed snapshot after every index deploy)
firebase firestore:indexes --project elhamd-erp-b755a \
  | node scripts/snapshot-deployed-indexes.mjs
```

Treat the tables in this document as the curated **rationale** for a shape, not
as proof the shape exists. `scripts/check-indexes.mjs` is the proof: it validates
every query shape against the *deployed* snapshot and fails with
`FAILED_PRECONDITION` context when a shape is only in the wish list. The 1–48
numbering below is the historical numbering of the original index batch, not the
size of the file — read it as "which shape, and why", never as "how many indexes
exist".

### Known gap: one shape still needs a deploy

`stocktakes (status ASC, createdAt DESC)` is declared and correct, but
`stocktakes` has **no deployed composite at all**, so
`InventoryService.listStocktakes` fails at runtime. It cannot be reshaped
deploy-free (a status filter on top of a `createdAt`-ordered page would silently
drop rows), so it is tracked in the `NEEDS_DEPLOY` map in
`scripts/check-indexes.mjs`: the guard prints it as a loud warning on every run
and still exits 0, so the debt stays visible without being able to hide. Deploy
it with the command above, then refresh the snapshot and delete the entry.

| Category | Original batch | Numbering |
|----------|----------------|-----------|
| System | 9 | 1–9 |
| Master Data | 6 | 10–15 |
| Inventory | 8 | 16–23 |
| Procurement | 8 | 24–31 |
| Production | 7 | 32–38 |
| Sales | 10 | 39–48 |
| **Total (original batch)** | **48** | **1–48** |

## Composite Index Priority (Top 10)

Priority given to composite indexes that enable the most frequent queries:

1. `audit_logs`: `resource` + `resourceId` + `timestamp` (audit trail)
2. `stock_movements`: `productId` + `createdAt` (product history)
3. `notifications`: `userId` + `createdAt` (notification feed)
4. `notifications`: `userId` + `isRead` (unread count)
5. `products`: `categoryId` + `isActive` (category listing)
6. `purchase_orders`: `supplierId` + `status` (supplier PO view)
7. `boms`: `productId` + `status` (active BOMs per product)
8. `production_orders`: `productId` + `status` (production by product)
9. `sales_orders`: `customerId` + `status` (customer orders)
10. `documents`: `deletedAt` + `name` (bounded document list)


## Deployment

Add these indexes via Firebase Console or `firebase.json`:
```json
{
  "firestore": {
    "indexes": [
      { "collectionGroup": "audit_logs", "queryScope": "COLLECTION",
        "fields": [
          { "fieldPath": "resource", "order": "ASCENDING" },
          { "fieldPath": "resourceId", "order": "ASCENDING" },
          { "fieldPath": "timestamp", "order": "DESCENDING" }
        ]
      }
    ]
  }
}
```

## Query → Index Regression Rule (2026-09-16 hardening batch)

Any service query that combines **2+ `where(==)` filters with an
`orderBy`**, or a **range `where(>=/<=)` with an `orderBy` on a different
field**, throws `FAILED_PRECONDITION` at runtime unless a matching composite
index exists in `firestore.indexes.json`. Single-`==` queries and
`getAll()` need no composite index.

Rules for new indexes (Firestore field-order requirement):

- Equality fields first (any relative order), then the orderBy field last.
- Prefix-search pairs (`field >= term && field <= term\uf8ff` + orderBy
  another field) MUST list the range field first, e.g.
  `(invoiceNumber ASC, invoiceDate DESC)` — never orderBy-first.
- The orderBy direction must match the code (`DESC` vs `ASC`); e.g.
  `getLatestBalance` orders `periodId desc`, so
  `(accountId ASC, periodId DESC)` is a separate index from
  `(accountId ASC, periodId ASC)`.
- Only ONE range field per query is allowed — `getOpenPeriodForDate`
  queries `status == + startDate <=` and filters `endDate >=` client-side
  (see `FiscalPeriodService`); no index can cover two ranges.

2026-09-16 batch (+47 indexes, 60 → 107): covered previously unindexed
collections (`production_routings`, `quality_inspections`,
`maintenance_work_orders`, `supplier_prices`, `demand_forecasts`,
`stock_bin_balances`, `fx_rates`, `pick_lists`, `sales_returns`,
`dunning_notices`, `purchase_requisitions`, `bank_transactions`,
`depreciation_runs`, `assets`), 3-field combos
(`customerId+status+invoiceDate`, `supplierId+status+invoiceDate`,
`direction+status+paymentDate`, `productId+status+createdAt`),
AR/AP aging (`status+dueDate`), prefix-search pairs
(`invoiceNumber` ×2, `paymentNumber`, `requestedBy`), and the
`account_balances (accountId,periodId DESC)` direction fix.
Existing `purchase_orders (poNumber,createdAt DESC)` was already
range-field-first — no flip needed. Deployed with
`firebase deploy --only firestore:indexes --project elhamd-erp-b755a`;
verify READY state in the Firebase console (Indexes tab) before relying on
the new filter combos in the UI.

## TTL / retention policy (admin-identity tranche)

`firestore.indexes.json` now carries an explicit (empty) `fieldOverrides`
array so the absence of a TTL policy is a recorded decision rather than an
omission.

**Decision: no TTL policy is configured for `audit_logs`.** `audit_logs` is
the append-only compliance trail: it backs the audit screen, the per-resource
and per-actor history, and the anti-forgery guarantees in `firestore.rules`
(an entry can never be updated or deleted, so a TTL policy would be the only
way to remove one). Enabling a TTL on `timestamp` would silently delete
evidence after a fixed age with no archive step, and no retention requirement
has been agreed with the business, so the trail is kept indefinitely until a
retention period and an archival path are both decided.

If a retention period is agreed later, add it as a single entry:

```json
{
  "collectionGroup": "audit_logs",
  "fieldPath": "timestamp",
  "ttl": true,
  "indexes": []
}
```

and deploy with `firebase deploy --only firestore:indexes`. Do not add it
without an export/archival job in place.

## 2026-09-25 admin-identity tranche indexes

| Collection | Fields | Query it serves |
|---|---|---|
| ~~`users`~~ | ~~`firebaseUid ASC, deletedAt ASC, displayName ASC`~~ | **Not deployed.** `UsersService.getByFirebaseUid` now uses a single `firebaseUid` equality (automatic index) + a browser-side `deletedAt` test. Listed here so the declared-but-unused entry is not mistaken for coverage. |
| `audit_logs` | `resource ASC, timestamp DESC` | audit screen resource-prefix filter |
| `audit_logs` | `action ASC, userId ASC, timestamp DESC` | audit screen action + actor filter |
| `audit_logs` | `action ASC, resource ASC, timestamp DESC` | audit screen action + resource filter |
| `audit_logs` | `userId ASC, resource ASC, timestamp DESC` | audit screen actor + resource filter |
| `audit_logs` | `action ASC, userId ASC, resource ASC, timestamp DESC` | audit screen with all three filters set |

| `users` | `deletedAt ASC, displayName ASC` (**deployed**) | `UsersService.listActive` — the employee picker and the notification fanout. Deactivated staff are dropped in the browser (`isActive !== false`), so this is the whole shape; the `(isActive, deletedAt, displayName)` composite this section previously claimed to cover is declared but **not deployed** and is no longer used. |
| `users` | `firebaseUid` only (automatic) | `UsersService.getByFirebaseUid` — a single equality on the Auth uid plus a browser-side `deletedAt` test. The `(firebaseUid, deletedAt, displayName)` composite listed above is declared but **not deployed**. |

## 2026-09-26 read-budget HIGH tranche indexes

The HIGH tranche replaced unbounded full-collection reads on user-facing paths
with bounded / aggregated / server-filtered queries. Three new composite
indexes were required; every other shape it introduced is served by
Firestore's automatic single-field index (orderBy-only or a single equality /
`in` filter) and is listed here so the next person does not have to re-derive it.

| Collection | Fields | Query it serves |
|---|---|---|
| `goods_receipts` | `status ASC, purchaseOrderId ASC` | `CommitmentReportService.getOpenCommitments` — posted receipts for up to 30 open POs per `in` query. The old `(purchaseOrderId, status)` index cannot serve the status filter first. |
| `deliveries` | `status ASC, salesOrderId ASC` | `CommitmentReportService.getOpenCommitments` — completed deliveries for up to 30 open SOs per `in` query. |
| `sales_orders` | `status ASC, createdAt DESC` | `SalesService.listSalesOrders` — the bounded sales-order picker behind the documents page and future report tabs. |

Bounded shapes that need no composite index:

- `stock_levels`: `orderBy(productName ASC)` for the reports stock tab, and
  `where(quantity < 0)` for the dashboard's negative-stock aggregation.
- `production_orders` / `purchase_orders` / `sales_orders`:
  `orderBy(createdAt DESC)` for the reports page window.
- `quality_inspections`: `orderBy(scheduledDate DESC)`.
- `ncrs`: `orderBy(reportedDate DESC)`, plus `where(goodsReceiptId in [...])`
  and `where(source == 'supplier')` for the supplier scorecard.
- `products`: `orderBy(name ASC)` — the single bounded ABC-class page that
  replaced one `products.getById` per distinct product.
- `notifications`: the existing `(userId ASC, createdAt DESC)` serves the
  paginated mailbox and the existing `(userId ASC, isRead ASC)` serves both the
  unread count aggregation and the bounded mark-all scan.

## Read-budget guards

| Guard | Proves |
|---|---|
| `node scripts/check-indexes.mjs` | every enumerated query shape **and every governed picker shape** is served by an index in `scripts/deployed-indexes.snapshot.json` (the live set), not merely declared in `firestore.indexes.json`. `--wishlist` re-runs the same check against the wish list for the deploy audit. |
| `node scripts/check-read-budget.mjs` | the HIGH-tranche paths stay bounded AND the reference pickers stay on a deployed shape: no `isActive` equality in any picker read, the shared cap and browser-side active filter in one module, the cost-centre picker on the automatic single-field `name` query, a thin cost-centre hook, the employee picker on `(deletedAt, displayName)`, no 200/500-row reference list on the documents page, no per-parent query in a `for` loop, one bounded page for the form defaults, batched notification writes, and no whole-collection read behind a document-chain edge |
| `node scripts/probe-kpi-queries.mjs` | the real query shapes (including every shape this tranche added) are accepted by the live/emulated backend — the last word on whether an index actually serves them |

All three run in CI (`.github/workflows/ci.yml`): the duplicate-index parse
check, `check-indexes.mjs` and `check-read-budget.mjs` each fail the build, so
a query shape without a **deployed** index — or an index nobody queries — cannot
land unnoticed.

Both guards take an optional root directory argument
(`node scripts/check-indexes.mjs <root>`, `node scripts/check-read-budget.mjs <root>`)
so their own test suites can replay each rule against a sandbox copy of the
pre-fix shapes and prove the guards actually fail on a regression rather than
passing vacuously:

- `src/services/__tests__/indexGuard.deployed.test.ts`
- `src/services/__tests__/readBudget.guard.test.ts`
