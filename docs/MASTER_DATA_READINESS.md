# Master Data Readiness Review

## Entities

| Entity | Types | Service | Store | RBAC | Audit | Status |
|--------|-------|---------|-------|------|-------|--------|
| Products | ✓ (products.ts) | - | - | ✓ (products:*) | ✓ (BaseService) | Schema ready, no CRUD service |
| Categories | ✓ (categories.ts) | - | - | ✓ (categories:*) | ✓ (BaseService) | Schema ready, no CRUD service |
| Suppliers | ✓ (suppliers.ts) | - | - | ✓ (suppliers:*) | ✓ (BaseService) | Schema ready, no CRUD service |
| Customers | ✓ (customers.ts) | - | - | ✓ (customers:*) | ✓ (BaseService) | Schema ready, no CRUD service |
| Warehouses | ✓ (warehouses.ts) | - | - | ✓ (warehouses:*) | ✓ (BaseService) | Schema ready, no CRUD service |
| Locations | ✓ (locations.ts) | - | - | - | ✓ (BaseService) | Schema ready, no CRUD service |

## Ready Items

1. **Firestore type definitions** — All 6 entity types exist in `src/types/firebase/` with Create/Update variants
2. **Collection constants** — All 6 collection names in `src/constants/collections.ts`
3. **BaseService** — Generic CRUD with pagination, soft delete, audit logging ready for extension
4. **Permission types** — `Permission` union type includes all master data permissions
5. **Auth store** — RBAC initialization fixed (F1 resolved); `hasPermission`/`hasAnyPermission`/`hasAllPermissions` working
6. **ProtectedRoute** — Route guards with permission checks operational
7. **Sidebar** — Nav filtering by permissions operational
8. **Audit framework** — `AuditService.log()` and `BaseService` audit wrappers (`createWithAudit`, `updateWithAudit`, `deleteWithAudit`) ready
9. **Code splitting** — Lazy loading for all route pages implemented
10. **Error handling** — `ErrorBoundary` wrapping application root

## Missing Items

1. **Entity CRUD services** — Need 6 services extending `BaseService` (ProductsService, CategoriesService, SuppliersService, CustomersService, WarehousesService, LocationsService)
2. **Entity stores** — Need hooks/stores with TanStack Query for each entity
3. **List pages** — Paginated, sortable, searchable list views for each entity
4. **Create/Edit forms** — Modal dialogs with React Hook Form + Zod validation
5. **Details drawer** — Reusable details view component
6. **Data table** — Reusable table with pagination, sorting, search, filters
7. **Form components** — `FormDialog`, `ConfirmDialog` reusable wrappers
8. **Entity layout** — `EntityPageLayout`, `EntityActions` reusable wrappers
9. **Routes** — `/master-data/products`, `/master-data/categories`, etc.
10. **Sidebar updates** — Master Data sub-navigation items
11. **Soft delete** — No UI for soft delete confirmation flow

## Risks

1. **Locations lacks RBAC** — No `locations:*` permissions exist in the `Permission` type. Must be added before implementation.
2. **Permission granularity** — Current `products:write` covers both create and edit. Master Data requires only `{entity}:read`, `{entity}:write`, `{entity}:delete` — no additional granularity needed.
3. **Category selector** — Products need a category dropdown. The categories service must be operational before product forms work.
4. **Warehouse-Location relationship** — Warehouses reference a `locationId`. Locations must be seeded first or handled with a nullable/optional field.
5. **No custom hooks pattern** — TanStack Query hooks need to be created for each entity. No existing pattern to follow in the codebase — first of its kind.

## Recommendations

1. **Add `locations:*` permissions** to the `Permission` union type before Master Data implementation
2. **Create one reusable `createEntityService(collection)` factory** or extend BaseService for each of the 6 entities
3. **Create a generic `useEntityQuery` hook** that wraps TanStack Query for list/detail queries with pagination
4. **Implement Categories first** — simplest entity, establishes patterns, needed for Products
5. **Implement Products last** — has the most dependencies (categories reference)
6. **Use `BaseService.softDelete()`** for delete operations to maintain audit trail
7. **Standardize form patterns** — Use `react-hook-form` + `zod` + `@hookform/resolvers` consistently across all entities
8. **Wire `date-fns`** for date formatting in audit logs and timestamps

## Dependencies

| Dep | Needed For | Status |
|-----|------------|--------|
| `react-hook-form` | Form validation in create/edit dialogs | Installed, unused |
| `zod` | Schema validation | Installed, unused |
| `@hookform/resolvers` | Zod + react-hook-form bridge | Installed, unused |
| `@tanstack/react-table` | Data table with sorting/filtering | Installed, unused |
| `date-fns` | Date formatting in tables/details | Installed, unused |

All are available for Master Data implementation. No additional installs needed.
