/**
 * Canonical "open" order-status vocabularies.
 *
 * These lists live here rather than on the services that write the statuses
 * because `ProductsService` needs them for its delete guard, and importing
 * `ProcurementService`/`SalesService` into `ProductsService` creates an import
 * cycle that breaks module initialisation (11 suites failed to collect). A
 * leaf module with no imports keeps the single-source guarantee without the
 * cycle — and a hand-maintained copy of a status vocabulary is exactly how the
 * production-order delete guard came to be wrong twice.
 *
 * Each list is every NON-TERMINAL status of its entity. Terminal statuses are
 * deliberately absent: a completed/short-closed order is no longer an open
 * commitment and must not block a master-data delete.
 */

/** Non-terminal purchase orders. Terminal: `completed`, `cancelled`. */
export const OPEN_PO_STATUSES = ['draft', 'approved', 'sent', 'partially_received'] as const;

/** Non-terminal sales orders. Terminal: `completed`, `cancelled`. */
export const OPEN_SALES_ORDER_STATUSES = ['draft', 'pending', 'approved', 'partially_delivered'] as const;