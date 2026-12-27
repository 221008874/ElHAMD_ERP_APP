# UX Complexity — Executive Summary

**Application:** ELHAMD ERP (factory-erp)
**Scope:** Full application — 16 modules, 80+ pages, ~45 workflows
**Audit type:** Documentation-only audit (no code changes)
**Prepared:** 2026-12-27

---

## Overall Complexity Assessment

The application is **functionally complete but operationally complex** for non-technical employees. It follows a traditional ERP pattern: every module has its own list/create/edit/approve/post lifecycle, status machine, and permission gates. While business rules are well protected (accounting integrity, inventory consistency, audit trails, permission enforcement), the user pays a complexity tax in clicks, decisions, and manual data entry.

**Rating: Moderate-to-High complexity.** A new operator needs training before being productive. Common tasks require navigating multiple screens, remembering status transitions, and entering data that the system could derive.

---

## Most Problematic Workflows

| Rank | Workflow | Modules | Why it is problematic |
|------|----------|---------|----------------------|
| 1 | Create purchase order from requisition | Procurement → Accounting | Requisition must be drafted, submitted, approved, then a separate PO created, approved, sent, receipt posted, invoice matched, payment made — 8+ state transitions across 4 screens |
| 2 | Run a production order | Production | BOM → Routing → Work Center → Production Order (pending→approved→processing→completed) with cost reconciliation; each step requires a separate screen and often a different role |
| 3 | Receive goods into stock | Procurement → Inventory | PO → Goods Receipt (draft→posted) with put-away, quality hold, NCR check, bin allocation |
| 4 | Close a sales order with delivery | Sales → Inventory → Accounting | Quotation → Sales Order → Delivery → Customer Invoice → Payment, with credit-limit checks and partial delivery handling |
| 5 | Fix a stock discrepancy | Inventory → Accounting | Stock adjustment requires inventory:write + accounting:write + accounting:post (three permissions) |

---

## Top 10 Simplification Opportunities

| # | Finding | Module | Priority | Effort | Benefit |
|---|---------|--------|----------|--------|---------|
| 1 | No unified inbox — users check 6+ list pages for pending work | All | P0 | Medium | Reduces context switching; one place to act |
| 2 | Production order creation requires BOM, routing, warehouse, cost center — all manual selection | Production | P0 | Medium | Auto-suggest defaults from product master |
| 3 | Requisition → PO → GR → Invoice → Payment is 6 manual handoffs | Procurement | P0 | Large | Auto-create PO from approved requisition; one-click receive |
| 4 | Stock adjustment needs 3 permissions (inventory:write + accounting:write + accounting:post) | Inventory | P1 | Small | Bundle into single "stock correction" permission or auto-post |
| 5 | Status machines have 6+ states with subtle differences (draft/pending/submitted/approved/processing/partially_completed/completed/cancelled) | All | P1 | Large | Merge into 4 universal states (Draft, Submitted, Approved, Completed/Cancelled) |
| 6 | Approvals page covers only procurement; production/sales/inventory approvals live on their own pages | Approvals | P1 | Medium | Extend Approvals Center to all modules |
| 7 | Same data re-entered across modules (product, quantity, unit, price) | All | P1 | Medium | Copy-forward from source document (PO→GR, SO→Delivery, Requisition→PO) |
| 8 | No bulk actions — each order/lot/invoice must be opened individually | All | P2 | Medium | Bulk approve, bulk receive, bulk complete |
| 9 | Error messages sometimes generic ("فشل إنشاء أمر الشراء") without resolution path | All | P2 | Small | Actionable error messages with suggested fix |
| 10 | Deep navigation — common actions buried 3+ levels deep | Navigation | P2 | Small | Quick-create FAB on dashboard for top 5 actions |

---

## Do Not Change (Necessary Complexity)

These must remain for business correctness:

- **Accounting posting gates** (accounting:write + accounting:post) — journal entries must be authorized
- **Production cost snapshots** (bomSnapshot frozen at order creation) — historical cost integrity
- **No self-approval** — segregation of duties
- **Overproduction override requires production:approve + reason** — audit trail for exceptions
- **One active BOM/routing per product+plant+window** — costing consistency
- **Completed orders cannot be edited** — immutability; use reverse transactions
- **Fiscal period locks** — accounting period integrity

---

## Evidence Base

Every finding references specific file paths and line numbers inspected during this audit. Full findings with evidence are in `audit/UX-COMPLEXITY-FINDINGS.md`.

**Key files audited:**
- `src/app/routes/index.tsx` — 80+ routes across 16 modules
- `src/app/pages/DashboardPage.tsx` — module shortcuts, KPI cards, alerts
- `src/app/pages/ApprovalsPage.tsx` — central approval center (procurement only)
- `src/modules/production/pages/ProductionOrdersPage.tsx` — order lifecycle
- `src/modules/production/pages/ProductionOrderDetailPage.tsx` — cost reconciliation
- `src/modules/procurement/pages/RequisitionsPage.tsx` — requisition workflow
- `src/modules/procurement/pages/PurchaseOrdersPage.tsx` — PO lifecycle (13-column table)
- `src/modules/procurement/pages/GoodsReceiptsPage.tsx` — receipt/post/put-away
- `src/modules/inventory/pages/StockAdjustmentsPage.tsx` — adjustment with 3-permission gate
- `src/modules/sales/pages/SalesOrdersPage.tsx` — order-to-delivery flow
- `src/modules/sales/pages/DeliveriesPage.tsx` — delivery with credit override
- `src/modules/accounting/pages/JournalEntriesPage.tsx` — posting/reverse
- `src/modules/quality/pages/NcrsPage.tsx` — NCR disposition workflow
- `src/modules/master-data/pages/ProductsPage.tsx` — product master
