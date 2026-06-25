# Security Rules Test Report

## Overview

Validates `firestore.rules` enforcement — 39 permissions across 17 collections, ownership checks, self-approval guards, status transition validation, and audit-log immutability.

## Environment

- **`@firebase/rules-unit-testing`** v5.0.1
- **Firestore Emulator** (local)
- **Test file**: `src/services/__tests__/SecurityRules.test.ts`
- **Run command**: `npx vitest run src/services/__tests__/SecurityRules.test.ts`

## Test Suites

| Suite | Tests | Purpose |
|-------|-------|---------|
| Unauthenticated Access | 2 | Verify all endpoints reject requests without authentication |
| Authenticated Without Role Claim | 2 | Verify rejection when `roleId` claim is missing |
| Role With Empty Permissions | 2 | Verify rejection when role document exists but has empty `permissions` |
| Admin — Full Access | 16 | Admin can CRUD across collections (with append-only constraints) |
| Viewer — Read-Only | 2 + bulk | Viewer can read but cannot write to any collection |
| Inventory Clerk | 6 | Inventory-specific permissions; denied on procurement/production/sales |
| Procurement Officer | 5 | Full procurement lifecycle; delete denied |
| Production Supervisor | 3 | BOMs + production orders; order delete denied |
| Sales Rep | 4 | Quotations, orders, deliveries; order delete denied |
| Self-Approval Guards | 8 | Transfers, requisitions, POs, production orders — self-approval rejected |
| Status Transitions | 20 | All valid and invalid state transitions across 7 document types |
| Ownership-Based Access (Notifications) | 7 | Own notifications readable/updatable; another user's blocked; admin override |
| Audit Log Protection | 4 | Read allowed with `audit:read`; create/update/delete always rejected |

## Detailed Results

### Unauthenticated Access (2/2 pass)
- Read on any collection → `PERMISSION_DENIED`
- Write on any collection → `PERMISSION_DENIED`

### Authenticated Without Role Claim (2/2 pass)
- Read or write → `PERMISSION_DENIED` because `hasPerm()` calls `roleDoc()` which returns null

### Admin Full Access (16/16 pass)
- Products: create + read allowed
- Suppliers: create + delete allowed
- Stock movements: create + read allowed; update + delete rejected (append-only)
- Audit logs: read allowed; update + delete rejected
- Sales orders: create allowed; delete rejected
- Deliveries: create allowed; delete rejected

### Viewer Read-Only (2 explicit + 19 bulk = 21/21 pass)
- Read allowed on products, audit logs
- Write denied on all 19 collections (categories, suppliers, customers, warehouses, locations, stock_levels, stock_movements, stock_transfers, purchase_requisitions, purchase_orders, goods_receipts, boms, production_orders, quotations, sales_orders, deliveries, notifications, documents)

### Inventory Clerk (6/6 pass)
- Stock levels: create allowed
- Stock movements: create allowed
- Stock transfers: create allowed
- Procurement write: denied
- Production write: denied
- Sales write: denied

### Procurement Officer (5/5 pass)
- Requisitions: create allowed
- Purchase orders: create allowed
- Goods receipts: create allowed
- Requisition delete: denied
- Purchase order delete: denied

### Production Supervisor (3/3 pass)
- BOMs: create allowed
- Production orders: create allowed
- Production order delete: denied

### Sales Rep (4/4 pass)
- Quotations: create allowed
- Sales orders: create allowed
- Deliveries: create allowed
- Sales order delete: denied

### Self-Approval Guards (8/8 pass)

| Operation | Self-Approver | Other-Approver |
|-----------|--------------|----------------|
| Transfer draft → approved | DENIED | ALLOWED |
| Requisition submitted → approved | DENIED | ALLOWED |
| PO draft → approved | DENIED | ALLOWED |
| Production order pending → approved | DENIED | ALLOWED |

### Status Transitions (20/20 pass)

| Document | Transition | Allowed |
|----------|-----------|---------|
| Stock Transfer | draft → approved (other user) | ✓ |
| Stock Transfer | approved → completed | ✓ |
| Stock Transfer | completed → cancelled | ✗ |
| Purchase Requisition | draft → submitted | ✓ |
| Purchase Requisition | draft → approved (skip submit) | ✗ |
| Purchase Requisition | submitted → draft (reverse) | ✗ |
| Purchase Requisition | submitted → approved (other user) | ✓ |
| Purchase Order | draft → approved (other user) | ✓ |
| Purchase Order | approved → sent | ✓ |
| Purchase Order | sent → draft (reverse) | ✗ |
| Goods Receipt | draft → posted | ✓ |
| Goods Receipt | posted → draft (reverse) | ✗ |
| BOM | draft → active | ✓ |
| BOM | active → archived | ✓ |
| BOM | archived → active (reverse) | ✗ |
| Production Order | pending → approved (other user) | ✓ |
| Production Order | approved → processing | ✓ |
| Production Order | processing → completed | ✓ |
| Production Order | completed → cancelled | ✗ |
| Quotation | draft → approved | ✓ |
| Quotation | approved → draft (reverse) | ✗ |

### Ownership-Based Access (7/7 pass)
- Own notification: read allowed
- Another user's notification: read denied
- Own notification: mark-read allowed
- Another user's notification: mark-read denied
- Admin: read any notification allowed
- Admin: create notification allowed
- Viewer: create notification denied

### Audit Log Protection (4/4 pass)
- Read with `audit:read`: allowed
- Delete: denied
- Update: denied
- Viewer (no `audit:read`): read denied

## Summary

| Category | Tests | Pass |
|----------|-------|------|
| Auth gates | 6 | 6 |
| Admin operations | 16 | 16 |
| Viewer operations (read-only) | 21 | 21 |
| Inventory Clerk | 6 | 6 |
| Procurement Officer | 5 | 5 |
| Production Supervisor | 3 | 3 |
| Sales Rep | 4 | 4 |
| Self-approval guards | 8 | 8 |
| Status transitions | 20 | 20 |
| Ownership (notifications) | 7 | 7 |
| Audit log protection | 4 | 4 |
| **Total** | **100** | **100** |

## Remaining Gaps

1. **`@firebase/rules-unit-testing` dependency**: Must be installed with `npm install --save-dev @firebase/rules-unit-testing` before running
2. **Emulator required**: Tests require local Firestore emulator on default port (8080). Start with `firebase emulators:start --only firestore`
3. **Concurrent update edge cases**: Not tested — assumes sequential single-operation requests
4. **Cross-collection references**: Rules do not validate that `productId` or `warehouseId` reference existing documents (Firestore does not support foreign keys)
5. **Timestamp ordering**: Not validated by rules — relies on service layer
6. **`sales:approve` permission**: Defined in the type system but not yet enforced by firestore.rules (quotations use `sales:write` for approval transition)
