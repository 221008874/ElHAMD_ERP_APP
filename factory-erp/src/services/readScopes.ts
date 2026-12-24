/**
 * READ SCOPE REGISTRY — the named, reviewed exemptions from a bounded read.
 *
 * WHY A REGISTRY AND NOT A BOOLEAN
 * -------------------------------
 * `BaseService.query()` reads every document a filter matches when no limit is
 * given, and `getAll()` cannot even take a filter. The obvious fix — a default
 * `limit()` — silently truncates, which turns a read-budget problem into a
 * correctness problem (a KPI that is quietly computed over the first N rows).
 * The obvious escape hatch — `unbounded: true` — is worse: it is invisible at
 * the call site, it cannot be reviewed, and it turns every future reader into
 * someone who has to guess which reads are safe.
 *
 * So opting out is a NAMED SCOPE, and a name only exists here, with a proof of
 * why the document count is structurally bounded. Adding a scope is a visible
 * diff someone has to argue for; `scripts/check-read-scopes.mjs` fails when a
 * name is unregistered, unused, missing its proof, claiming a ceiling the live
 * data already exceeds, or naming a transactional collection at all.
 *
 * WHAT MAY NOT BE HERE
 * -------------------
 * `NEVER_EXEMPT` is the anti-dumping-ground rule. A transactional or
 * append-only collection is not "small enough" — it grows with the business, so
 * it must be paginated, windowed or aggregated instead. The registry cannot
 * launder an unbounded read of one of those into a "justified" exemption; the
 * only ways out are a real limit or a real query shape.
 *
 * MEASURED EVIDENCE
 * -----------------
 * `audit/.collection-cardinality.json` holds the measured document counts
 * (`capturedAt`, project `elhamd-erp-b755a`, ids only). It supports the
 * ceilings; it never justifies one on its own. Today's counts are small for
 * almost everything (roles: 5, stock_levels: 36, journal_entries: 3), so a
 * ceiling justified only by "the table is small today" would be worthless the
 * day the company grows — hence `proof` has to be structural.
 */

/** Collections that may never carry an exemption, whatever the argument. */
export const NEVER_EXEMPT: readonly string[] = [
  // ledger + money
  'journal_entries', 'account_balances', 'audit_logs', 'payments',
  'supplier_invoices', 'customer_invoices', 'credit_notes', 'fx_revaluations',
  'depreciation_runs', 'payroll_runs', 'customer_credit_reservations',
  'delivery_return_ledgers', 'dunning_notices', 'bank_transactions',
  // stock that moves
  'stock_levels', 'stock_movements', 'stock_lots', 'serial_numbers',
  'stock_bin_balances', 'inventory_reservations', 'stocktakes',
  'stock_transfers', 'goods_receipts', 'purchase_returns',
  // order flow
  'purchase_requisitions', 'purchase_orders', 'blanket_orders', 'rfqs',
  'quotations', 'sales_orders', 'deliveries', 'sales_returns', 'pick_lists',
  // production + quality + maintenance + assets
  'production_orders', 'production_stages', 'bom_revisions',
  'bom_activation_claims', 'production_reservations',
  'quality_inspections', 'ncrs', 'capas',
  'quality_metrics', 'maintenance_work_orders', 'spare_part_usage',
  'depreciation_runs', 'asset_depreciations',
  // comms + files
  'notifications', 'documents',
] as const;

export type ReadScopeCollection = string;

export interface ReadScopeEntry {
  /** The collection this scope may be used on. */
  readonly collection: ReadScopeCollection;
  /**
   * Structural bound: the document count cannot exceed this BY CONSTRUCTION,
   * independent of how much data the business creates.
   */
  readonly structuralCeiling: number;
  /** Why the bound is structural. Must be an argument, not a restatement. */
  readonly proof: string;
  /**
   * How this collection GROWS. This is the architectural decision behind the
   * ceiling: "one row per role", "one row per accounting period", "does not
   * grow with documents".
   *
   * Mandatory above `LARGE_CEILING_THRESHOLD`, because a big number with no
   * growth model is just a wish — the shape a ceiling takes when it is being
   * used as a substitute for pagination rather than as a description of a bound
   * that pagination cannot express.
   */
  readonly growthModel?: string;
  /**
   * What the paginated alternative WOULD be, and why it does not apply here.
   *
   * Mandatory on every entry. It is the field that keeps a ceiling honest: an
   * exemption that cannot say "we looked at paging and it does not work here"
   * is an exemption that has not been earned. Read budget note: the honest
   * answer is often "paging does apply, this entry should not exist" — and that
   * is a legitimate thing to write, because it means the read is on the
   * remediation list.
   */
  readonly paginationAlternative: string;
  /** Measured document count when the entry was reviewed (supporting, not proof). */
  readonly measuredCount?: number;
  readonly reviewedOn: string;
}

/**
 * Above this, an entry must carry a `growthModel` as well as a proof.
 *
 * 200 is roughly where a "structural" claim stops being self-evident: below it a
 * bound is easy to reason about (a company has tens of roles, a handful of tax
 * codes), above it the number needs an architectural argument, not just a
 * bigger figure.
 */
export const LARGE_CEILING_THRESHOLD = 200;

export const READ_SCOPE_REGISTRY = {
  /**
   * Roles, read whole. Administrative reference data, not a business document:
   * the seeded set is 7 roles and a company has tens at most.
   *
   * Two of the three call sites are CORRECTNESS reads, not display reads:
   * `updateRole` / `deactivateRole` project the role set as it WILL be and
   * refuse to narrow away the last `roles:write` authority. A limit there would
   * silently weaken a safety check, which is exactly why this is a named scope
   * with a proof rather than a `limit(200)` nobody looks at twice.
   */
  'role-administration-table': {
    collection: 'roles',
    structuralCeiling: 50,
    proof:
      'Roles are administrative reference data created by an admin, not a business document: the seeded set is 7. '
      + 'Two of the three call sites are the last-roles:write authority check, which must see the COMPLETE set to be '
      + 'correct. Ceiling 50 so a role-explosion bug shows up as a guard failure instead of a silently wrong check.',
    growthModel:
      'Grows by ROLES a company defines. Independent of documents, invoices, stock and users — creating a user does not '
      + 'create a role.',
    paginationAlternative:
      'A page would work for the role PICKER and is not used there because the picker is a whole-list affordance over '
      + 'tens of rows. It does NOT work for the two authority checks: updateRole/deactivateRole project the role set as it '
      + 'will be and refuse to narrow away the last roles:write holder, which is meaningless over a page — a role on page 2 '
      + 'would be invisible to the check and the floor could be removed by accident.',
    measuredCount: 5,
    reviewedOn: '2026-10-04',
  },

  /**
   * The permission projection, keyed BY role id: one document per role.
   * `firestore.rules` dereferences it by roleId, so the row count is the role
   * count by construction — it cannot grow with documents, invoices or stock.
   */
  'permission-index-keyed-by-role': {
    collection: 'role_permission_index',
    structuralCeiling: 50,
    proof:
      'Keyed by roleId: one row per role, written by RolePermissionIndexService.project over the roles collection. '
      + 'firestore.rules dereferences it by roleId, so the row count is the role count by construction, not a data volume.',
    growthModel:
      'Exactly one row per role, rewritten in place when a role changes (RolePermissionIndexService.project upserts on '
      + 'roleId). The row count equals the role count at all times; it has a join key, not a growth driver.',
    paginationAlternative:
      'Pagination would break the contract: the rules read this projection with get(/roles/$(roleId())) INSIDE a rule '
      + 'evaluation, and the app reads it to compare a saved role against the live permission set. Both need every row, and '
      + 'a partial read here would silently under-report a permission and lock a role out of its own capability.',
    measuredCount: 1,
    reviewedOn: '2026-10-04',
  },

  /**
   * The chart of accounts, read whole for report classification and for posting
   * validation. Ledger STRUCTURE rather than ledger volume: one row per account,
   * curated by an accountant, seeded at 43.
   *
   * `getReportAccounts` feeds every financial statement, and
   * `getPostingAccounts` gates every posting path, so both need the complete
   * chart — a truncated chart would drop accounts from the balance sheet or, far
   * worse, from posting validation.
   */
  'chart-of-accounts-structure': {
    collection: 'accounts',
    structuralCeiling: 1000,
    proof:
      'One row per account in a curated chart (43 seeded). This is ledger STRUCTURE, not ledger volume: it does not grow '
      + 'with transactions, invoices or stock. getReportAccounts feeds the financial statements and getPostingAccounts '
      + 'gates every posting, so both require the complete chart — a silent truncation would drop accounts from a '
      + 'balance sheet or from posting validation.',
    growthModel:
      'Grows by ACCOUNT a finance team opens. It is deliberately slow-growing and human-curated: adding an account is a '
      + 'deliberate accounting change, not a side effect of doing business. 1000 is ~20x the seeded chart and roughly two '
      + 'decades of account creation for a mid-size company; a chart that approaches it means the numbering scheme broke, '
      + 'which is exactly when this ceiling should fail loudly.',
    paginationAlternative:
      'Examined and rejected, and the reason is ORDER DEPENDENCE rather than volume: reports need every account to place '
      + 'each journal LINE into a statement section, and posting validation needs every account to resolve the parent of a '
      + 'posting account. A page would produce a report whose totals depend on which page was loaded, and a validator that '
      + 'accepts an account it cannot see. The correct alternative at this size is a maintained summary document, which '
      + 'would carry the SAME completeness requirement — so paging is not the fix here, and the ceiling is the honest bound. '
      + 'Revisit if the chart passes ~200 accounts: at that point the sections should be precomputed per account.',
    measuredCount: 43,
    reviewedOn: '2026-10-04',
  },
} as const satisfies Record<string, ReadScopeEntry>;

export type ReadScopeKey = keyof typeof READ_SCOPE_REGISTRY;

export const READ_SCOPE_KEYS = Object.keys(READ_SCOPE_REGISTRY) as ReadScopeKey[];

/** Compile-time: an exemption can never name a collection in NEVER_EXEMPT. */
export type AssertNeverExempt<T extends ReadScopeCollection> = T extends (typeof NEVER_EXEMPT)[number]
  ? never
  : T;

export function isRegisteredScope(value: string): value is ReadScopeKey {
  return Object.prototype.hasOwnProperty.call(READ_SCOPE_REGISTRY, value);
}
