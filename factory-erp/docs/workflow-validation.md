# Core Workflow Validation

## Procurement Flow

### Expected: Requisition → Approval → Purchase Order → Goods Receipt

| Step | Method | Status | Notes |
|------|--------|--------|-------|
| Create requisition | `createRequisition()` | ✅ Works | Creates draft with requestedBy, items |
| Submit requisition | `submitRequisition()` | ✅ Works | draft → submitted |
| Approve requisition | `approveRequisition()` | ✅ Works | submitted → approved; self-approval blocked |
| Create PO from requisition | `createPurchaseOrderFromRequisition()` | ✅ Works | Copies items, links via requisitionId |
| Approve PO | `approvePurchaseOrder()` | ✅ Works | draft → approved; self-approval blocked |
| Send PO | `sendPurchaseOrder()` | ✅ Works | approved → sent |
| Create goods receipt | `createGoodsReceipt()` | ✅ Works | Does NOT validate PO is in `sent` status |
| Post goods receipt | `postGoodsReceipt()` | ⚠️ Bug | Updates inventory + PO status |

### 🔴 Bug: Partial-receipt logic broken

**File**: `ProcurementService.ts:474-477`

```typescript
const receivedTotal = gr.items.reduce((s, i) => s + i.quantity, 0);
const orderedTotal = po.items.reduce((s, i) => s + i.quantity, 0);
const allReceived = receivedTotal >= orderedTotal;
```

This sums quantities across ALL products. Example: a PO with 10 units of product A and 5 units of product B — receiving 15 units of product A alone would mark the PO as `completed` even though product B was never received. Should compare per-product, not aggregate.

### 🔴 Bug: Can create goods receipt against draft PO

**File**: `ProcurementService.ts:415-420` — only checks PO doc exists, not its status. A GR can be created against a PO that hasn't been sent yet.

### 🔴 Missing: No "fulfilled" tracking on requisition

Requisitions stay at `approved` after PO creation. No way to tell if the requisition has been acted on.

---

## Inventory Flow

### Expected: Stock Adjustment → Stock Transfer

| Step | Method | Status | Notes |
|------|--------|--------|-------|
| Adjust stock | `createAdjustment()` | ✅ Works | Calculates delta, creates movement, atomic |
| Create transfer | `createTransfer()` | ✅ Works | draft status |
| Approve transfer | `approveTransfer()` | ✅ Works | draft → approved; self-approval blocked |
| Complete transfer | `completeTransfer()` | ✅ Works | Decrements source, increments destination, 2 movements |
| Cancel transfer | `cancelTransfer()` | ✅ Works | |

### 🟡 Warning: `updateStockQuantity()` (line 40) changes stock without creating a movement record

This method bypasses audit tracking. If called directly by any code path, inventory changes happen silently with no trail.

### 🟡 Warning: `createMovement()` (line 127) creates movement records without changing stock

Standalone movement logging that doesn't affect stock_levels. If called directly, inventory and movements will be out of sync.

### 🟡 Race condition: `resolveStockLevelId()` runs outside transactions

**File**: `InventoryTransactionService.ts:12-28` — queries Firestore for a stock level ID, but the actual creation/update happens later inside a transaction. Two concurrent requests for the same product+warehouse could both get `null` and both try to create a new document. The second transaction should detect the conflict via re-read, but the generated document ID (pre-resolved) could differ.

---

## Production Flow

### Expected: BOM → Production Order → Approval → Start → Complete → Inventory Update

| Step | Method | Status | Notes |
|------|--------|--------|-------|
| Create BOM | `createBom()` | ✅ Works | draft status |
| Activate BOM | `activateBom()` | ✅ Works | draft → active; checks no other active BOM exists |
| Create production order | `createProductionOrder()` | 🔴 **Bug** | pending status; does NOT store `createdBy` |
| Approve order | `approveProductionOrder()` | 🔴 **Bug** | Self-approval guard broken — `createdBy` is undefined |
| Start production | `startProduction()` | 🔴 **Bug** | Overwrites planned startDate |
| Complete production | `completeProduction()` | ✅ Works | Decrements raw materials, increments finished goods, atomic |
| Cancel order | `cancelProductionOrder()` | ✅ Works | |
| Archive BOM | `archiveBom()` | ✅ Works | active/draft → archived |

### 🔴 Bug: `createdBy` never stored in production orders

**File**: `ProductionService.ts:75-96`

```typescript
const { startDate, ...rest } = data;
```

The destructuring only pulls `startDate` out of `data`. The `createdBy` field is **not part of the `ProductionOrderCreate` type** (defined in `production_orders.ts` lines 18-25), so it's never included in `data`. The document is created without `createdBy`.

**Impact**: `approveProductionOrder()` at line 107 checks `order.createdBy === authCtx.userId` for self-approval guard. Since `order.createdBy` is always `undefined`, this check **never fails** — anyone can approve their own production order.

### 🔴 Bug: `startProduction()` overwrites planned start date

**File**: `ProductionService.ts:146`

```typescript
ctx.update(ref, { status: 'processing', startDate: Timestamp.fromDate(new Date()) });
```

The user's planned `startDate` is replaced with the current timestamp. The planned date from the `ProductionOrderCreate` is lost.

### 🟡 Missing: No raw material reservation at `startProduction`

Materials are only decremented at `completeProduction`. If stock runs out between start and complete (due to another production run or stock adjustment), completion will fail with insufficient stock. A factory producing the same product from multiple orders could have one order fail after processing for hours.

### 🟡 Race condition: `activateBom()` checks for duplicate outside transaction

**File**: `ProductionService.ts:268-274` — queries for an existing active BOM, then runs a transaction to activate. Between the query and the transaction write, another request could also activate a BOM for the same product, resulting in two active BOMs.

---

## Sales Flow

### Expected: Quotation → Sales Order → Delivery

| Step | Method | Status | Notes |
|------|--------|--------|-------|
| Create quotation | `createQuotation()` | ✅ Works | draft status |
| Convert to order | `convertToOrder()` | ⚠️ Bug | Creates order + updates quotation draft→approved |
| Create delivery | `createDelivery()` | ✅ Works | pending status |
| Complete delivery | `completeDelivery()` | ✅ Works | pending → completed; decrements stock, writes out movements, auto-completes linked order; rejects non-pending deliveries |

### ✅ Resolved: `completeDelivery()` updates inventory and validates status

**File**: `SalesService.ts` — resolves stock level IDs per item, checks sufficient stock, decrements `quantity`/`availableQuantity`, writes `out` movement records (`referenceType: delivery`), auto-completes the linked sales order when `pending`/`approved`, and re-checks the delivery status inside the business transaction so a double-complete is rejected (`Only pending deliveries can be completed`).

### 🔴 Missing: No data continuity between stages

`convertToOrder()` at line 74 accepts a `SalesOrderCreate` parameter that is entirely manual — quotation data is NOT copied forward. The caller must re-specify all items, subtotal, tax, total. Similarly, `createDelivery()` takes items from the caller, not from the sales order. Manual re-entry at every step is error-prone.

### 🟡 Missing: No stock reservation or decrement at order/approval

Sales orders do not touch inventory at any point. No `reserveStock()`, no decrement on order creation or delivery.

### 🟡 Missing: No sales order status transitions

Sales orders stay at `pending` forever. The firestore rules allow any update with `sales:write` — no state machine.

---

## Cross-Cutting Issues

### 🔴 Critical: Audit logs never written

**File**: `firestore.rules:321` — `allow create: if false` for `audit_logs`
**File**: `TransactionContext.ts` — writes audit via client-side `runTransaction(db, ...)`

Every `runBusinessTransaction()` call with audit metadata will fail with Firestore permission denied. No audit trail is ever actually written.

### 🟡 Missing: No stock reservation system

The `StockLevel` type has `reservedQuantity` field but no service method ever writes to it. Sales orders and production starts should reserve stock.

---

## Summary

| Flow | Status | Blockers |
|------|--------|----------|
| **Procurement** | ⚠️ Works with bugs | Partial-receipt logic (🔴), GR against draft PO (🔴), no fulfillment tracking |
| **Inventory** | ✅ Works | Clean adjustment + transfer; audit gap on `updateStockQuantity()` (🟡) |
| **Production** | ⚠️ Works with bugs | Self-approval broken (🔴), startDate overwritten (🔴), no material reservation (🟡) |
| **Sales** | ❌ Broken | No inventory decrement on delivery (🔴), no data continuity (🔴) |
| **Audit** | ❌ Broken | Rules block client-side writes (🔴) |
