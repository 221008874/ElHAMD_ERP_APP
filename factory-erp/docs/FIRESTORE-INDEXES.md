# Firestore Index Strategy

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
| 9 | `referenceType` Asc + `referenceId` Asc | Composite | DocumentService.getByReference — documents linked to a record |

---

### Master Data Collections

#### `products`

| Index | Fields | Sort | Reason |
|-------|--------|------|--------|
| 10 | `categoryId` Asc + `isActive` Asc | Composite | InventoryService.getProductsByCategory — active products in category |
| 11 | `code` Asc | Single | Lookup by product code |
| 12 | `isActive` Asc | Single | Filter active/inactive products |

#### `categories`

| Index | Fields | Sort | Reason |
|-------|--------|------|--------|
| 13 | `parentId` Asc | Single | Lookup child categories |

#### `suppliers`

| Index | Fields | Sort | Reason |
|-------|--------|------|--------|
| 14 | `isActive` Asc | Single | ProcurementService.getSuppliersByStatus |

#### `customers`

| Index | Fields | Sort | Reason |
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

| Category | Count | Indexes |
|----------|-------|---------|
| System | 9 | 1–9 |
| Master Data | 6 | 10–15 |
| Inventory | 8 | 16–23 |
| Procurement | 8 | 24–31 |
| Production | 7 | 32–38 |
| Sales | 10 | 39–48 |
| **Total** | **48** | **1–48** |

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
10. `documents`: `referenceType` + `referenceId` (document lookup)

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
