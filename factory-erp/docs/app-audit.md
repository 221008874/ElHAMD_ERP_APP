# App Audit: Missing, Incomplete, and Incoherent Features

Generated from current codebase state (2026-08-02).

---

## 1. MISSING FEATURES (no UI, no service, or no integration)

### 1.1 Notifications UI
- **NotificationService** exists with full CRUD (`send`, `getByUser`, `getUnreadCount`, `markAsRead`, `markAllAsRead`).
- **No UI component** imports or displays notifications. No bell icon, no notifications page, no unread badge.
- `src/modules/settings/` has no notifications sub-page. `AppLayout.tsx` header has no notification indicator.
- **Impact**: Users cannot see alerts. Notifications are written (e.g., by audit/transaction code) but invisible.
- **Evidence**: `git grep` for `NotificationService` in `src/modules/` and `src/app/` returns zero hits outside the service file itself and `services/index.ts` re-export.

### 1.2 Audit Log Viewer
- **AuditService** exists with `log()`, `getByResource()`, `getByUser()`, `getRecent()`.
- **No UI page** to view audit logs. No route, no sidebar entry, no component.
- **Impact**: Audit trail is written (rules allow create if `userId == uid`) but never viewed by users. Compliance/forensics impossible.
- **Evidence**: `git grep` for `audit_logs` in `src/modules/` and `src/app/` returns zero hits outside services/types/rules.

### 1.3 Roles Management UI
- **UsersPage** lets you assign existing roles to users (role dropdown filtered by permissions).
- **No RolesPage** exists. No route for `/admin/roles` or similar. No UI to create/edit/delete roles or manage permissions.
- Roles can only be managed via the seed script (`scripts/seed-emulator.ts`) or the `update-role` API endpoint.
- **Impact**: Permission changes require code changes or API calls, not admin UI.
- **Evidence**: `src/app/routes/index.tsx` has no roles management route. `Sidebar.tsx` has no roles nav item.

### 1.4 General Settings Page — ✅ ADDRESSED (2026-08-16)
- `src/modules/settings/pages/GeneralSettingsPage.tsx` + `SettingsService.ts` (singleton doc `settings/general`), route `/settings/general` (`settings:read`), sidebar item with child-level permission filter.
- Settings: company name, currency, default warehouse, low-stock/expiry/negative-stock toggles.
- Rules: `settings` read = `settings:read||settings:write`, write = `settings:write`, delete denied.

### 1.5 Invoicing / Accounts Payable / Accounts Receivable
- Procurement ends at Goods Receipt (no purchase invoice, no AP tracking).
- Sales ends at Delivery (no sales invoice, no AR tracking).
- The `ELHAMD ERP.md` design scope does not include invoicing, so this is **by-design absent** for MVP, but the gap between delivery/GR and financial close is notable.

### 1.6 Orphaned Collections (rules + types exist, no service integration)

| Collection | Rules | Types | Service | UI |
|---|---|---|---|---|
| `production_stages` | Yes | Yes | **None** | None |
| `bom_revisions` | Yes | Yes | BomRevisionService | BomRevisionsDialog (BomsPage) |
| `spare_part_usage` | Yes | Yes | AssetService | WorkOrdersPage parts-used picker |
| `warehouse_zones` | Yes | Yes | **None** | None |
| `warehouse_bins` | Yes | Yes | **None** | None |
| `mrp_runs` | Yes | Yes | MrpService (reads) | MrpDashboardPage (partial) |
| `mrp_results` | Yes | Yes | MrpService (reads) | MrpDashboardPage (partial) |
| `mrp_planned_orders` | Yes | Yes | MrpService (reads/writes) | None |
| `stock_lots` | Yes | Yes | InventoryService (partial) | LotsPage (read-only list) |
| `serial_numbers` | Yes | Yes | InventoryService (partial) | SerialNumbersPage (read-only list) |
| `quality_metrics` | Yes | Yes | **None** — no writer anywhere | None |
| `bank_statements` | Yes | Yes | **None** — writer (`BankReconciliationService`) removed 2026-09-24 in `e6b8c9a` | None (route + page removed with it) |
| `bank_transactions` | Yes | Yes | **None** — same removal as `bank_statements` | None |

- `quality_metrics` was previously listed here as written by "AnalyticsService +
  QualityService". That was wrong: both files only `import type` the
  `QualityDashboardSummary` shape and compute the summary from *other*
  collections. `COLLECTIONS.QUALITY_METRICS` has zero references in `src/`, and
  nothing in `api/` writes it. A production backup taken 2026-09-26 records
  `quality_metrics: 0` documents. Verified by exhaustive whole-repo search; see
  `audit/static/` and the SA-03 audit.
- The three collections above are the subject of an SA-03 "dead rule" decision —
  see `audit/SA-03-CREATE-RULE-STATIC-AUDIT.md` for why the `match` blocks were
  deliberately NOT removed in the offline phase.

- **production_stages**: The `ProductionOrder` lifecycle (pending→approved→processing→completed) has no stage tracking despite the collection and rules existing.
- **bom_revisions**: ✅ ADDRESSED (2026-08-16) — `BomRevisionsDialog` on BomsPage: list, create new revision (version + reason), approve/supersede.
- **spare_part_usage**: ✅ ADDRESSED (2026-08-16) — work-order completion dialog records per-part usage (`recordSparePartUsage`); `spare_part_usage` composite indexes added.
- **warehouse_zones/bins**: The WarehouseLayoutPage exists as a route but has no service to create/manage zones or bins.
- **mrp_planned_orders**: MRP generates planned orders but there is no UI to review/act on them.

### 1.7 i18n System
- `src/i18n/ar.ts`, `src/i18n/index.ts`, `src/i18n/useTranslation.ts` exist.
- **Zero components** import or use `useTranslation()` or `t()`. All UI strings are hardcoded Arabic.
- The i18n infrastructure is dead code — not wired into the app.
- **Impact**: English/internationalization cannot be added without rewriting every string.

---

## 2. INCOMPLETE FEATURES (partially implemented)

### 2.1 Sidebar Navigation Gaps
6 pages have routes but **no sidebar links**, making them undiscoverable:

| Route | Page | Module |
|---|---|---|
| `/inventory/lots` | LotsPage | Inventory |
| `/inventory/serial-numbers` | SerialNumbersPage | Inventory |
| `/inventory/warehouse-layout` | WarehouseLayoutPage | Inventory |
| `/production/work-centers` | WorkCentersPage | Production |
| `/production/routings` | RoutingsPage | Production |
| `/production/mrp` | MrpDashboardPage | Production |

- The sidebar Production section only lists dashboard/boms/orders. Work centers, routings, and MRP are unreachable from nav.
- The sidebar Inventory section omits lots, serial numbers, and warehouse layout.
- **Impact**: Users cannot discover these features; they must know the URL or be directed externally.

### 2.2 QuickCreateFab Gaps — ✅ ADDRESSED (2026-08-16)
- FAB now offers **24** quick-create actions: product, category, supplier, customer, warehouse, location, transfer, requisition, PO, goods receipt, BOM, production order, sales order, delivery, quotation, inspection, NCR, CAPA, asset, work order, spare part, document, user, role.
- Popup is scrollable (`max-h-[70dvh] overflow-y-auto`); each action role-gated by permission.

### 2.3 Sales Order Status Lifecycle
- Sales orders have no status transitions in the service layer (`SalesService`).
- Rules allow any update with `sales:write`, but the service never advances status (e.g., `pending→confirmed→shipped`).
- Orders stay at `pending` forever after creation.
- **Impact**: No workflow enforcement for sales orders.

### 2.4 Stock Reservation
- `StockLevel` type has a `reservedQuantity` field.
- **No service method** ever writes to `reservedQuantity`.
- Sales orders and production order starts should reserve stock but do not.
- **Impact**: Over-selling or over-committing inventory is possible.

### 2.5 Quality Metrics Dashboard
- `quality_metrics` collection has rules and types, but **no writer and no reader**.
  AnalyticsService and QualityService do not read it — they import the
  `QualityDashboardSummary` *type* and compute the summary from inspections, NCRs
  and CAPAs. Corrected 2026-09-27; the previous version of this document claimed
  they read the collection.
- No dedicated metrics page or dashboard widget in the Quality section.
- The QualityDashboardPage shows computed metrics but has no drill-down.

### 2.6 Documents API — Vercel-only
- The `api/documents/*` routes use GitHub API for file storage (per design doc).
- These routes require a GitHub token and repo access — only functional in production (Vercel).
- In local dev/emulator mode, the DocumentsPage uses Firestore directly (not the API routes).
- **Impact**: Document upload/download works differently in dev vs production. The API routes are untested locally.

### 2.7 useSettings Hook Naming
- File: `src/modules/settings/hooks/useSettings.ts`
- Exports: `useUpdateProfile` and `useChangePassword` — **not** `useSettings`.
- The filename is misleading; no hook named `useSettings` exists.

---

## 3. INCOHERENT FEATURES (contradictions, duplication, or structural issues)

### 3.1 RoleService vs RolesService (Duplicate)
- **RoleService** (`src/services/RoleService.ts`): Singleton `BaseService<Role>` for `roles` collection. No extra methods. Used by `authStore.ts`.
- **RolesService** (`src/services/RolesService.ts`): Singleton `BaseService<Role>` for the **same** `roles` collection. Adds only `getAllRoles()`. Used by `useRoles.ts`.
- Both point to `COLLECTIONS.ROLES`. The only difference is `getAllRoles()` on RolesService.
- **Impact**: Unnecessary duplication. One service should suffice. The singleton pattern means both instances share state, but having two class definitions for the same collection is confusing and violates "never duplicate interfaces" (design rule #5).

### 3.2 BaseEntityService vs BaseService (Inconsistent Base Class)
- **BaseEntityService** is used by master data services: `CategoriesService`, `CustomersService`, `DocumentService`, `LocationsService`, `ProductsService`, `SuppliersService`, `UsersService`, `WarehousesService`.
- **BaseService** is used directly by transaction services: `ProcurementService`, `ProductionService`, `SalesService`, `InventoryService`, `InventoryTransactionService`.
- The two base classes have different APIs. Master data services use `BaseEntityService` while operational services extend `BaseService` directly.
- **Impact**: Inconsistent patterns. New services must choose which base to extend, and the inconsistency makes the codebase harder to navigate.

### 3.3 SalesPage Is a Redirect Shell
- `SalesPage` (`src/modules/sales/pages/SalesPage.tsx`) is 5 lines: `<Navigate to="/sales/dashboard" replace />`.
- The sidebar links to `/sales/dashboard`, not `/sales`. The index route at `/sales` just redirects.
- **Impact**: Unnecessary indirection. The route adds no value.

### 3.4 Notifications Backend-Only
- The `notifications` collection has full rules (create/read/update/delete with ownership guards).
- `NotificationService` has full CRUD.
- But **no UI component** reads or displays notifications.
- The system is a backend-only feature — notifications are created but never surfaced to users.

### 3.5 Audit Logs Backend-Only
- `audit_logs` collection has rules allowing create (userId==uid) and read (audit:read).
- `AuditService` has log/query methods.
- But **no UI component** displays audit logs.
- The audit trail is written and queryable by service but invisible to users.

### 3.6 InventoryTransactionService Public Methods Can Desync
- `updateStockQuantity()` (line 40) changes stock **without** creating a movement record — bypasses audit trail.
- `createMovement()` (line 127) creates a movement record **without** changing stock levels.
- Both are public methods that can be called standalone, leading to inventory/movement desync if used incorrectly.
- **Impact**: If any code path calls `updateStockQuantity` without also calling `createMovement`, the stock and movements collections diverge silently.

### 3.7 `production_stages` Collection Orphaned
- Rules, types, and `ProductionStageService` exist.
- But `ProductionService.createProductionOrder()` does **not** create stages for a new order.
- No service method advances a production order through stages.
- The `ProductionStageService` is never imported by any page, hook, or other service.
- **Impact**: The stages infrastructure exists but is never used in the production order lifecycle.

---

## 4. VERIFIED BUG FIXES (since workflow-validation.md)

The following bugs documented in `docs/workflow-validation.md` have been **fixed** in the current codebase:

| Bug | Status | Evidence |
|---|---|---|
| GR allowed against draft PO | **Fixed** | `ProcurementService.createGoodsReceipt()` line 438 validates `po.status !== 'sent' && po.status !== 'partially_received'` |
| GR completion uses aggregate quantity | **Fixed** | `ProcurementService.postGoodsReceipt()` lines 519-535 use per-product `receivedByProduct`/`orderedByProduct` Maps |
| `completeDelivery` did not decrement inventory | **Fixed** | `SalesService.completeDelivery()` lines 132-168 resolve stock levels, check quantity, decrement stock, create movements |
| `createProductionOrder` did not store `createdBy` | **Fixed** | `ProductionService.createProductionOrder()` line 89 sets `createdBy: ctx.userId` |
| `startProduction` overwrote planned startDate | **Fixed** | `ProductionService.startProduction()` line 147 sets only `status: 'processing', updatedAt, updatedBy` — does not touch `startDate` |
| Self-approval guard broken (createdBy undefined) | **Fixed** | `createdBy` is now stored; `approveProductionOrder()` line 108 checks `order.createdBy === authCtx.userId` |
| Audit logs blocked by rules (`allow create: if false`) | **Fixed** | Rules now allow create if `userId == request.auth.uid` |
| RBAC role fetch missing from authStore | **Fixed** | `authStore.initialize()` calls `resolveUserFromFirebase()` which fetches role doc via `loadUserRole()` |
| `withSecurityRulesDisabled` used wrong v5 API | **Fixed** | `seedRoles()` now uses callback form: `testEnv.withSecurityRulesDisabled(async (ctx) => {...})` |
| `seedRoles` cross-suite doc collisions | **Fixed** | `clearFirestore()` added at start of `seedRoles()` |

---

## 5. ITEMS TO VERIFY (from old docs, not yet confirmed current)

| Item | Old Doc | Action Needed |
|---|---|---|
| `activateBom()` duplicate-active-BOM race | workflow-validation.md §Production | Check if duplicate check is now inside a transaction |
| `resolveStockLevelId()` outside transactions | workflow-validation.md §Inventory | Check if ID generation is now inside transaction |
  | `completeDelivery()` idempotent (no status check) | ✅ **Fixed** | in-transaction status re-check now throws `Only pending deliveries can be completed` for non-pending deliveries |
| `convertToOrder()` no data continuity | workflow-validation.md §Sales | Verify current `convertToOrder` copies quotation data |
| `createDelivery()` takes caller items | workflow-validation.md §Sales | Verify current `createDelivery` pulls from sales order |

---

## 6. SUMMARY

| Category | Count | Severity Distribution |
|---|---|---|
| Missing features | 6 major + 11 orphaned collections | 3 High, 3 Medium, 11 Low |
| Incomplete features | 7 | 2 High, 4 Medium, 1 Low |
| Incoherent features | 7 | 2 High, 3 Medium, 2 Low |
| Verified fixes | 9 bugs fixed | N/A |

**Top 5 actionable items** (highest impact):
1. **Add notifications UI** — backend exists, zero frontend. Quick win.
2. **Add audit log viewer** — backend exists, zero frontend. Important for compliance.
3. **Add roles management UI** — currently admin-only via API/seed script.
4. **Wire i18n system** — dead code since day one; 300+ hardcoded Arabic strings.
5. **Fix sidebar nav gaps** — 6 pages unreachable from navigation.

---

## 7. EXECUTION STATUS (updated 2026-08-03)

All top-5 actionable items are **DONE**:

| # | Item | Status | Where |
|---|---|---|---|
| 1 | Notifications UI | ✅ | `src/modules/settings/pages/NotificationsPage.tsx`, `src/modules/settings/hooks/useNotifications.ts`, `src/app/components/NotificationBell.tsx` |
| 2 | Audit log viewer | ✅ | `src/modules/admin/pages/AuditLogsPage.tsx`, route `/audit-logs` (`audit:read`) |
| 3 | Roles management UI | ✅ | `src/modules/admin/pages/RolesPage.tsx`, route `/roles` (`roles:read`); create/edit/delete persist via `rolesService` |
| 4 | i18n wiring | ✅ (chrome) | `Sidebar`, `AppLayout`, `NotificationBell`, `QuickCreateFab` use `useTranslation()`; 50+ pages still hardcoded Arabic |
| 5 | Sidebar nav gaps | ✅ | lots/serial-numbers/warehouse-layout under Inventory; work-centers/routings/mrp under Production |

**Extra fixes this round:**
- `RolesPage` mutations previously threw "admin-only" placeholder errors — now real `create/update/delete` calls (rules permit writes with `roles:write`; self-role modification still denied).
- Consolidated duplicate `RoleService`/`RolesService` → single `RolesService` (`RoleService.ts` deleted).
- `ALL_PERMISSIONS` constant used instead of hardcoded permission array.
- Added missing `nav.*`/`sidebar.*`/`quickCreate.*` keys to `ar.ts`.

**High-value service gaps round:**
- **Stock reservation** — `InventoryTransactionService.reserveStock`/`releaseStock`; `SalesService.confirmSalesOrder` reserves stock + advances `pending→approved` (self-guard against over-reservation), `cancelSalesOrder` releases reservation, `completeDelivery` now consumes reservations (reserved-aware `quantity/reservedQuantity/availableQuantity` math) and completes `approved` orders too.
- **Sales order lifecycle** — new `confirmSalesOrder`/`cancelSalesOrder` with status guards and atomic audit; `firestore.rules` now lets `sales:write` update `stock_levels` **only** on `reservedQuantity`/`availableQuantity` (inventory writes still require `inventory:write`).
- **production_stages wired into order lifecycle** — `ProductionService.createProductionOrder` auto-creates stages from the product's active routing (or explicit `routingId`); `startProduction` starts the first pending stage; `completeProduction` completes open stages; `cancelProductionOrder` skips open stages.
- New fields: `SalesOrder.warehouseId`, `ProductionOrder.routingId` (types only, optional).

**Verification:** `tsc` clean, build passes, eslint clean on changed service files, 170 tests pass (101 skipped), SecurityRules **101/101** green under emulator (8099) including 2 new reservation-write tests.

## 8. EXECUTION STATUS — round 2026-08-16 (General Settings + orphaned collections + FAB)

| Item | Status | Where |
|---|---|---|
| General Settings page | ✅ | `src/modules/settings/pages/GeneralSettingsPage.tsx`, `src/services/SettingsService.ts`, route `/settings/general` (`settings:read`), sidebar child-level permission filter |
| `bom_revisions` UI | ✅ | `BomRevisionsDialog` on BomsPage; `useApproveBomRevision`/`useSupersedeBomRevision` |
| `spare_part_usage` UI | ✅ | parts-used picker in WorkOrdersPage completion dialog; `useSparePartUsageList`/`useRecordSparePartUsage`; 2 composite indexes in `firestore.indexes.json` |
| QuickCreateFab expansion | ✅ | 5 → 24 actions, scrollable popup |

**Rule tests added** (`SecurityRules.test.ts`, now 122 green under emulator): `settings` read/write/delete semantics (settings-reader role + admin) and `spare_part_usage` append-only semantics (asset-manager role). Test env now targets the project's configured emulator port (127.0.0.1:8081).

**Verification:** `tsc -b` clean; vitest 185 non-rules tests pass; SecurityRules **122/122** green under emulator; `firestore.indexes.json` parses (93 indexes).

**Remaining backlog (not addressed):** page-level i18n on remaining modules; orphaned collections (`warehouse_zones/bins`, `mrp_planned_orders`); invoicing (by-design absent).