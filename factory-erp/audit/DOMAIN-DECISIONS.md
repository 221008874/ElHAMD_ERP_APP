# ELHAMD ERP — Domain Decisions Required

**Date:** 2026-09-28 · **HEAD:** `2c26829`
**Phase:** decision package only. No production behaviour was changed. No Firestore,
Firebase, emulator, E2E or network operation was performed.

**Purpose:** exactly two application-domain questions remain open. Both are
documented here with the evidence, the two options, and the consequence of each.
**No option is chosen.** These require a business decision, not a patch.

> Context: `audit/ELHAMD-ERP-CURRENT-APP-STATUS.md` §7 records the verification
> pass that produced this package. Three other questions that were previously
> listed as open were re-verified and are **not** decisions: sales-order "open"
> semantics and the "5 unreachable files" claim were both found to be
> non-defects, and one dead export of my own was removed.

**`2 DOMAIN DECISIONS REQUIRED`**
**`RUNTIME FIRESTORE VERIFICATION BLOCKED — SAFE ENVIRONMENT UNAVAILABLE`**

---

## DECISION 1 — Supplier invoice tax

### CURRENT BEHAVIOR

A supplier invoice's tax cannot be entered, so it is always zero.

| Step | Code | Behaviour |
|---|---|---|
| Line form | `SupplierInvoicesPage.tsx:131-134` | Renders `الكمية`, `الوحدة`, `سعر الوحدة`, and `الضريبة %` → writes `taxRate`. **There is no `taxAmount` input.** |
| New line | `SupplierInvoicesPage.tsx:652` | Seeds `{ …, taxRate: 0, taxAmount: 0, … }`. `taxAmount` is initialised to 0 and no control can ever change it. |
| Submission | `SupplierInvoicesPage.tsx:349-362` | `totalPrice = quantity × unitPrice` (net). `taxAmount` passes through untouched at 0. |
| Persistence | `InvoiceService.ts:142-144` (create), `:239-241` (update) | `subtotal = Σ totalPrice`; `taxTotal = Σ (taxAmount ?? 0)`; `total = subtotal + taxTotal`. **`taxRate` is never read.** |
| Posting | `AccountingEventHandler.ts:311-343` | `taxTotal = Σ taxAmount` = 0. If `taxTotal > 0.005 && !vatId` the whole entry returns `null` (`:319`) — with `taxTotal` always 0 this never fires. Dr Inventory = `totalPrice`, Dr VAT-input = **absent**, Cr AP = `d.total`. |
| Gate | `postingGates.ts:63-66` | Declares `supplierInvoice.vatField = 'defaultVatReceivableAccountId'` — *"VAT settings field required when the document carries tax"* — driven by `hasTax` (`:102-103`). |
| `hasTax` | `SupplierInvoicesPage.tsx:53` | `(l.taxAmount ?? 0) > 0.005` — reads `taxAmount`, so it is **always false**, so the VAT account is never demanded. |

**Net effect:** a user who types `15` into `الضريبة %` gets an invoice whose `total`
excludes tax, whose VAT-input journal line does not exist, and which is AP at net.
No error, no warning.

### EVIDENCE

The three sibling paths in the same codebase already disagree with each other:

| Path | Tax input offered | Total computed from | Tax reachable? |
|---|---|---|---|
| **Customer invoice (AR)** `CustomerInvoicesPage.tsx:524` | `الضريبة` → binds **directly to `taxAmount`** | `CustomerInvoiceService.ts:341-342` `Σ taxAmount` | **yes** |
| **Sales quotation / order** `QuotationsPage.tsx:669-670` → `taxRate` | `taxRate` (percent) | `SalesService.ts:74-85` `taxAmount` wins, **else** `netAmount × taxRate / 100` | **yes** |
| **Supplier invoice (AP)** `SupplierInvoicesPage.tsx:134` → `taxRate` | `taxRate` (percent) | `InvoiceService.ts:143` `Σ taxAmount` only | **no** |

Supporting facts:

- **The unit is not ambiguous.** Percent (0-100) is fixed by `supplierInvoiceSchema.ts:16-17`
  (`min(0).max(100)`), the form label `الضريبة %`, and the sales-side `LineItem.taxRate`
  documented `(0-100)` and consumed as `/100` in `SalesService.ts:78`.
- **The design already expects AP to carry VAT.** `postingGates.ts:63-66` declares
  `supplierInvoice.vatField = 'defaultVatReceivableAccountId'`, and
  `postGoodsReceipt`-style readiness is computed from `hasTax`. This VAT gate is
  declared in production code but **not test-covered** — `postingGates.test.ts`
  exercises `salesDelivery` only (`:31, :91, :101`).
- **Double-entry is already correct for tax.** `AccountingEventHandler.ts:324-342`
  would produce Dr Inventory (`totalPrice`) + Dr VAT-input (`taxTotal`) +
  Cr AP (`total`), which balances once tax exists. Pinned by
  `src/services/__tests__/VatPosting.test.ts` (totalPrice 1000 + taxAmount 150 →
  Dr Inventory 1000, Dr VAT 150, Cr AP 1150).
- **The rate is not informational anywhere else.** `SalesService` treats `taxRate`
  as a live derivation input, so the field has a working meaning in the system.

### OPTIONS

#### Option A — `taxRate` derives `taxAmount` and affects the invoice total

Mirror `SalesService.getSalesLineAmounts` (`:74-85`) on the AP side: keep
`taxAmount` as the stored authority, and when it is absent, derive it from
`totalPrice × taxRate / 100`.

*Changed behaviour:* typing `15` on a 1 000 net line yields `taxAmount = 150`,
`subtotal = 1 000`, `taxTotal = 150`, `total = 1 150`, and a Dr VAT-input line of 150.

*Financial consequences:*
- **Invoices that are entered today as net would post differently once the user
  types a rate** they were already typing and which was being ignored. The change
  is not prospective-only: it applies retroactively to any invoice re-saved after
  the change, and to any not-yet-posted draft.
- **A hard prerequisite appears.** `AccountingEventHandler.ts:319` returns `null`
  when `taxTotal > 0.005` and no `defaultVatReceivableAccountId` is configured,
  which makes `postInvoice` throw `AccountingPostingError` — the invoice becomes
  **unpostable**, not merely untaxed. The VAT-input account must be configured in
  Accounting Settings first. The account is not pre-seeded; it is a user-chosen id
  (validated by type in `AccountingService.ts:87`).
- Once a VAT-input account is configured, recoverable input VAT begins to
  accumulate on `defaultVatReceivableAccountId`. Whether that is *correct* depends
  on the tax regime and whether the business is VAT-registered and can recover input
  VAT — a question the codebase cannot answer.
- `hasTax` would become reachable, so the existing posting gate would start
  demanding the VAT account — a readiness behaviour change with a user-visible
  "cannot post" failure mode if unconfigured.

*Secondary work implied:* a decision on invoices already stored with a `taxRate`
and `taxAmount = 0` (leave as net, or re-derive on read) — a data-migration
question, not a code one.

#### Option B — supplier invoice requires an explicit tax-amount input contract

Give the AP line form a `taxAmount` control, matching the AR form
(`CustomerInvoicesPage.tsx:524`) that already exists and already works.

*Changed behaviour:* the user enters a tax **amount**; `taxAmount` is set
explicitly and the existing `Σ taxAmount` path is used unchanged. `taxRate` stops
being the tax input on this form (it may be retained as a reference/metadata field
if the product wants to record the quoted rate).

*Financial consequences:*
- The **same prerequisite and posting-failure mode applies** as Option A: a
  non-zero `taxAmount` triggers `AccountingEventHandler.ts:319`, so the VAT-input
  account must be configured or taxed invoices are unpostable.
- Invoices already entered with a `taxRate` and `taxAmount = 0` are unaffected —
  they stay net, which is the current behaviour. **No retroactive re-pricing
  risk**, unlike Option A.
- The unit ambiguity is removed from the input path entirely: the user supplies a
  currency amount, so no percent-vs-fraction decision is needed on this form.
- Makes the AP form consistent with the AR form, which is the only other invoice
  form in the app.
- Loses the convenience of rate-based entry, and the rate the supplier quoted is
  not captured unless `taxRate` is kept and surfaced.

*Secondary work implied:* deciding whether `taxRate` remains on the AP line
(carry the quoted rate for reference) or is removed from the form.

### AFFECTED FILES

**Option A**
- `src/services/InvoiceService.ts` — `:142-144`, `:239-241` (derive `taxAmount` / `taxTotal`)
- `src/services/AccountingEventHandler.ts` — `:316-322` (already correct; becomes reachable)
- `src/modules/accounting/pages/SupplierInvoicesPage.tsx` — `:53` (`hasTax`), `:652` (seed)
- `src/types/firebase/supplier_invoices.ts` — `:45-60` (field contract)
- `src/modules/accounting/schemas/supplierInvoiceSchema.ts` — `:16-17`
- New test alongside `src/services/__tests__/VatPosting.test.ts`
- `src/lib/postingGates.ts` — `:63-66` (gate becomes active)

**Option B**
- `src/modules/accounting/pages/SupplierInvoicesPage.tsx` — `:131-134` (add `taxAmount` control), `:652`
- `src/modules/accounting/schemas/supplierInvoiceSchema.ts` — `:16-17`
- `src/types/firebase/supplier_invoices.ts` — `:45-60`
- `src/services/InvoiceService.ts` / `AccountingEventHandler.ts` — **unchanged**; the existing `Σ taxAmount` path is already correct
- New form/derivation test

**Common to both:** `defaultVatReceivableAccountId` must be configurable and set in
Accounting Settings (`src/services/AccountingService.ts:87`,
`src/lib/postingGates.ts:65`) before any taxed invoice can post.

### USER/BUSINESS IMPACT

Today a purchasing user records a VAT invoice and believes the tax was captured.
It is not: the payable is understated, no input-VAT asset is recognised, and the
supplier statement will not agree with the ledger. The error is **silent** — no
warning, no blocked save — and it is on the normal path, not an edge case. Until
this is decided, AP tax reporting is not trustworthy.

The decision also determines whether input VAT is recoverable at all, which is a
tax-regime question outside the codebase.

### DECISION REQUIRED

1. **Option A or Option B?**
2. If A: what happens to invoices already stored with `taxRate > 0` and
   `taxAmount = 0` — re-derive, or leave net?
3. Is the business VAT-registered and able to recover input VAT? If not, neither
   option should make VAT postable and the form should instead state that tax is
   not tracked.

---

## DECISION 2 — CAPA "open" status

### CURRENT BEHAVIOR

`CapaStatus` has **8** members (`src/types/firebase/capa.ts:12`):
`open`, `investigating`, `action_planned`, `implementing`, `verifying`, `effective`,
`closed`, `cancelled`.

**The lifecycle is explicit and test-enforced** (`QualityService.ts:34-43`,
`requireTransition` at `:45-48`; illegal transitions throw and are asserted in
`QualityService.test.ts:537`):

```
open           → investigating | action_planned | cancelled
investigating  → action_planned | cancelled
action_planned → implementing | cancelled
implementing   → verifying | cancelled
verifying      → effective | open | cancelled      ← can be sent BACK to open
effective      → closed | open                    ← can be REOPENED
closed         → (terminal)
cancelled      → (terminal)
```

**Two code paths define "open", and they disagree on exactly one status.**

| Path | Definition | `verifying` open? | `effective` open? |
|---|---|---|---|
| **Page** `CapasPage.tsx:237-240` (`isOverdue`) and `:250-251` (`isTerminal`) | not `closed` / `effective` / `cancelled` | **YES** | no |
| **KPI** `QualityService.ts:858` (`openCapas`) and `:859` (`overdueCapas`) | `open, investigating, action_planned, implementing` | **NO** | no |

Everything else agrees: `closed` and `cancelled` are terminal and excluded by
both; `effective` is excluded by both (and `updateCapaStatus` sets
`completedDate` for `closed` **or** `effective` at `:741-742`, which corroborates
treating `effective` as done). `AnalyticsService.ts:136` is a pass-through to
`qualityService.getDashboardSummary()`, so its `zeroQuality()` is a
permission-denied placeholder, not a third definition.

**Nothing enforces CAPA openness.** Unlike NCR — where `getOpenNcrsForGr` blocks
`postGoodsReceipt`, which is what made the NCR divergence provable — **no posting
or workflow path queries open CAPAs.** Both consumers are reporting only: one KPI
and one overdue badge. No test pins either list; `capaFormDefaults.test.ts` covers
form defaults and `p0p1Fixes.test.ts` does not touch CAPA status semantics.

### EVIDENCE

- The page's rule is **deny-list** based (excludes 3 terminal-ish states), so it
  structurally includes `verifying`.
- The KPI's rule is **allow-list** based (names 4 states), so it structurally
  excludes `verifying`.
- The transition table makes `verifying` genuinely unresolved: a verification can
  fail and return the CAPA to `open` (`:39`).
- The filter list (`CapasPage.tsx:36-45`) offers all 8 statuses for manual
  selection (it omits `cancelled` from the dropdown, though the list handles it),
  so the page does not itself treat "open" as a filter concept.
- The comment left at `QualityService.ts:856-857` already records that this
  question was deliberately left open rather than guessed.

### OPTIONS

#### Option 1 — `verifying` counts as OPEN (the page's rule)

The KPI would become `open, investigating, action_planned, implementing, verifying`.

*Consequence:* a CAPA whose corrective actions are all complete and which is merely
awaiting an effectiveness-verification decision is counted as open, and — if its
`targetDate` has passed — counted **overdue**. Because `verifying` can be pushed
back to `open`, a failed verification would already resurface it as open work, so
treating it as open is defensible.

*Risk:* a CAPA can be flagged overdue and visually escalated even though no
corrective work is outstanding, purely because a verification meeting has not
happened. This inflates `overdueCapas` and creates pressure to close or re-date
CAPAs to clear the number. The page already behaves this way today, so the *page*
is the one that would currently be "wrong" under the KPI's view.

#### Option 2 — `verifying` does NOT count as OPEN (the KPI's rule)

The page's `isOverdue`/`isTerminal` would exclude `verifying`.

*Consequence:* a CAPA awaiting effectiveness sign-off is invisible in both
`openCapas` and `overdueCapas`. Nothing else in the system tracks it — there is no
enforcement guard and no other escalation — so **a CAPA can sit in `verifying`
indefinitely and silently age past its target date with no signal anywhere.**

*Risk:* the failure mode is a quiet stall rather than a false alarm.

### AFFECTED FILES

**Option 1**
- `src/services/QualityService.ts:858` — `openCapas` query, add `'verifying'`
- `src/services/QualityService.ts:859` — `overdueCapas` query, add `'verifying'`
- `src/services/__tests__/QualityService.test.ts` — extend the `getDashboardSummary` group
- `src/modules/quality/pages/CapasPage.tsx` — **no change** (already includes it)

**Option 2**
- `src/modules/quality/pages/CapasPage.tsx:237-240` — `isOverdue`, add `verifying` to the excluded set
- `src/modules/quality/pages/CapasPage.tsx:250-251` — `isTerminal`, add `verifying`
- `src/services/__tests__/QualityService.test.ts` — new tests asserting the KPI excludes `verifying`

**Either option — strongly recommended alongside it:** extract one shared
`isOpenCapa()` helper and have both the page and the KPI consume it, so the two
cannot drift again. This is the same shape as the `isOpenNcr` fix already applied
in `src/modules/procurement/lib/dashboardAlerts.ts` + its test.

### USER/BUSINESS IMPACT

Today the two views **actively contradict each other**, which is a defect
regardless of which definition is correct: a CAPA in `verifying` past its target
date is drawn as **overdue** on the CAPA page while the Quality dashboard reports
**0** open and **0** overdue. A quality manager cannot tell which number to trust,
and the two are derived from the same documents.

Whichever option is chosen, the practical question behind it is: **should a CAPA
whose actions are complete but which is not yet signed off be treated as
unresolved work?** That is a process question — how long verification may
legitimately lag, and whether the target date is meant to cover verification or
only the corrective action.

### DECISION REQUIRED

1. **Option 1 or Option 2?**
2. Is `targetDate` intended to cover the verification stage, or only the corrective
   action? (Determines whether a `verifying` CAPA can legitimately be overdue.)
3. Should the two paths be unified behind a single shared helper as part of the fix?

---

## Not revisited (per instruction)

`SA-02` (`LANDED — UNVERIFIED`), `SA-03`, `SA-06`, `F4-01`, `F4-02` — untouched.
Runtime verification for all of them remains
`RUNTIME FIRESTORE VERIFICATION BLOCKED — SAFE ENVIRONMENT UNAVAILABLE`: the only
configured project is the production `elhamd-erp-b755a`, the quota budget carries
`baselineUsage: null` / `quotaVerified: false`, the fail-closed guard denies (9
unmet conditions) with no override, and the only credentials present are the
production service account. No Firestore I/O was performed.

## Verification state at the time of writing

`npm run test:unit-only` 212/212 files, 2419/2419 tests · `npm run audit:offline`
9/9 guards · `npx tsc -b` · `npx tsc -p api/tsconfig.json` · `npx eslint .` ·
`npm run build` — all exit 0.
