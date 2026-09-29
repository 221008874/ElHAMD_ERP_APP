# SA-03 — static audit of the bare-permission `create` rules

> ## UPDATE 2026-09-28 — emulator execution completed: **38/38 AUTHORIZATION PATHS VERIFIED**
>
> The static audit below is unchanged and remains the source of truth for the
> *classification* of the 38 rules. What has changed is the **evidence class**: the
> authorization behaviour of all 38 has now been **executed** against the **local
> Firestore emulator** on the safe `demo-factory-erp` project. No production
> project, service-account credential, cloud query or network call to Firebase was
> involved. See **§7** at the end of this file.
>
> **Evidence class: `EMULATOR VERIFIED — NOT PRODUCTION VERIFIED`.** This does **not**
> upgrade the production-runtime status, which remains
> `BLOCKED — REQUIRES REAL FIRESTORE`.

**Method (original static pass):** pure source analysis. No rule was executed, no
emulator was started, no Firestore read/write/transaction occurred, no project was
queried. Every statement below is re-derivable offline:

```bash
node audit/static/create-rule-inventory.mjs --bare    # the 38 rules
node audit/static/create-rule-inventory.mjs --md      # all 77 create rules
```

**Reproducibility.** `create-rule-inventory.mjs` parses `firestore.rules` as text and
classifies a rule as *bare* only if, after removing every capability predicate
(`hasPerm`, `hasAnyPerm`, `hasAllPerms`, `isAuth`, `isDocumentNumberIssuer`) and the
surrounding boolean operators, **nothing is left**. That is the precise meaning of
"decided entirely by the caller's capability, validating nothing about the document".

## 0. Reconciliation with the previously stated count

The status report said **29**. The current file yields **38**. The difference is not a
contradiction to resolve by picking one — it is a definitional gap plus rule drift:

| Definition | Count |
|---|---|
| Previously reported | 29 |
| `allow create:` on one physical line, predicate only, anchored whole-line | 30 |
| **This audit: bare by predicate-stripping residue, any line span, any op list** | **38** |

The 8 extra rows are rules that are bare but do not match a single-line
`allow create: if hasPerm('…');` pattern — they use `hasAnyPerm` / `hasAllPerms`, an
`||` between two capabilities, or a line span. Full list is below. **Use 38 going
forward**; the extractor makes the number reproducible instead of a remembered figure.

Total: **77** `create` rules, of which **39 already carry a validator** and **38 are
bare**.

## 1. The 38 bare create rules

| # | Collection | Line | Capability | Verdict |
|---:|---|---:|---|---|
| 1 | `stock_transfers` | 1247 | `hasAnyPerm(['inventory:write','inventory:transfer'])` | C — payload is a side-effect of a two-phase transfer flow |
| 2 | `purchase_requisitions` | 1267 | `procurement:write` | **A** |
| 3 | `purchase_orders` | 1291 | `procurement:write` | **A** |
| 4 | `goods_receipts` | 1320 | `procurement:write` | **A** |
| 5 | `blanket_orders` | 1348 | `procurement:write` | **A** |
| 6 | `stocktakes` | 1371 | `inventory:write` | **A** |
| 7 | `stock_bin_balances` | 1392 | `inventory:write` | D — written only inside putaway/pick/move transactions |
| 8 | `purchase_returns` | 1400 | `procurement:write` | **A** |
| 9 | `boms` | 1417 | `production:write` | **A** |
| 10 | `bom_activation_claims` | 1452 | `production:write` | D — internal ledger written only by `activateBom`/`archiveBom` |
| 11 | `work_centers` | 1504 | `production:write` | **A** |
| 12 | `production_routings` | 1513 | `production:write` | **A** |
| 13 | `mrp_runs` | 1556 | `production:write` | C |
| 14 | `mrp_results` | 1565 | `production:write` | C |
| 15 | `mrp_planned_orders` | 1574 | `production:write` | C |
| 16 | `demand_forecasts` | 1581 | `production:write` | **A** |
| 17 | `inspection_plans` | 1588 | `quality:write` | **A** |
| 18 | `rfqs` | 1595 | `procurement:write` | **A** |
| 19 | `supplier_prices` | 1615 | `procurement:write` | **A** — but see §3, second writer has no validation |
| 20 | `quality_metrics` | 1688 | `quality:write` | **X — no writer exists** |
| 21 | `production_orders` | 2173 | `production:write` | **A** |
| 22 | `pick_lists` | 2284 | `sales:write` | D — side-effect of `createDelivery` |
| 23 | `price_lists` | 2320 | `sales:write` | **A** |
| 24 | `tax_codes` | 2328 | `accounting:write` | **A** — no service validation, UI only |
| 25 | `cost_centers` | 2336 | `accounting:write` | **A** — no service validation, UI only |
| 26 | `fx_revaluations` | 2344 | `hasAllPerms(['accounting:write','accounting:post'])` | C |
| 27 | `fx_rates` | 2353 | `accounting:write` | **A** — no service validation, UI only |
| 28 | `dunning_notices` | 2361 | `sales:write` | **A** |
| 29 | `credit_notes` | 2370 | `hasAnyPerm(['sales:write','procurement:write'])` | **A** |
| 30 | `accounts` | 2385 | `accounting:write` | **A** |
| 31 | `accounting_settings` | 2394 | `accounting:write` | **A** |
| 32 | `fiscal_periods` | 2529 | `accounting:write` | **A** |
| 33 | `account_balances` | 2538 | `accounting:write` | D — computed cache, field list is service-internal |
| 34 | `bank_statements` | 2593 | `accounting:write` | **X — no writer exists** |
| 35 | `bank_transactions` | 2600 | `accounting:write` | **X — no writer exists** |
| 36 | `depreciation_runs` | 2609 | `hasPerm('accounting:write') \|\| hasPerm('assets:write')` | C |
| 37 | `notifications` | 2717 | `settings:write` | **A** |
| 38 | `settings` | 2728 | `settings:write` | **A** |

## 2. Per-rule grounding: service payload, TS type, existing validation

Verdict key — what "safely improvable" would require:

- **A — safely improvable.** A TypeScript type exists **and** the writing service
  performs explicit, field-level validation with a deterministic failure. A rule-side
  mirror is mechanically derivable: every required field, type and enum the service
  already refuses can be transcribed one-to-one.
- **B — improvable but needs the payload enumerated first.** A type exists and there
  is validation, but the write happens inside a transaction as a *derived* document,
  so the exact field set the app can produce must be captured from a real write before
  any `hasOnly` allow-list is safe.
- **C — do not add a `hasOnly` allow-list.** The payload is large, computed, and
  version-coupled. A field-list rule here fails closed the first time the service adds
  an output field, with a runtime denial that looks like a random bug.
- **D — do not touch.** Internal/system-owned document. Constraining the client write
  buys nothing (the client cannot reach the interesting state on its own) and risks
  breaking a live flow.
- **X — dead rule.** No writer exists anywhere, client or Admin SDK.

| # | Collection | Service writer | TS type | Existing service validation | Verdict |
|---:|---|---|---|---|:---:|
| 1 | `stock_transfers` | `InventoryService.createTransfer` | `StockTransfer`, `StockTransferCreate` | `validateTransferData` — src+dst warehouse required and distinct, ≥1 item, per-item `productId` non-empty, `quantity` positive-finite | B |
| 2 | `purchase_requisitions` | `ProcurementService.createRequisition` | `PurchaseRequisition`, `…Create` | `validateProcurementLines` — ≥1 line, `productId` required and must exist, `quantity` positive-finite, `unitPrice` non-negative-finite, `totalPrice` recomputed | **A** |
| 3 | `purchase_orders` | `ProcurementService.createPurchaseOrder` | `PurchaseOrder`, `…Create` | `validateProcurementLines` + `normalizeTax` (tax non-negative-finite) + `assertTotalsMatch` (submitted subtotal/total must match computed within 0.01) | **A** |
| 4 | `goods_receipts` | `ProcurementService.createGoodsReceipt` | `GoodsReceipt`, `…Create` | PO state gate, ≥1 line, landed-cost `type` enum + amount ≥ 0, allocation-method enum, `assertReceiptPricesMatchPo`, `assertReceiptWithinTolerance`, `assertCumulativeReceivedWithinTolerance` | **A** |
| 5 | `blanket_orders` | `ProcurementService.createBlanketOrder` | `BlanketOrder`, `BlanketOrderCreate` | ≥1 line, `validTo > validFrom`, per-line `productId` non-empty, `committedQty > 0`, `unitPrice >= 0` | **A** |
| 6 | `stocktakes` | `InventoryService.createStocktake` | `Stocktake`, `StocktakeCreate` | `warehouseId` required; scope must resolve to ≥1 line | **A** |
| 7 | `stock_bin_balances` | `InventoryService.putawayToBin` / `pickFromBin` / `moveBetweenBins` | `StockBinBalance` | quantity > 0, bin exists / in warehouse / `isActive` / `isReceivable`, capacity not exceeded, sufficient stock. Deterministic id `${productId}_${binId}` | D |
| 8 | `purchase_returns` | `ProcurementService.createPurchaseReturn` | `PurchaseReturn`, `…Create` | PO+GR must exist, GR `posted` and on that PO, reason non-empty, ≥1 line, serial allocations rejected, lot required for lot-controlled products, `assertReturnWithinReceived` | **A** |
| 9 | `boms` | `ProductionService.createBom` | `Bom`, `BomCreate` | `normalizeBomItems` — ≥1 component, `productId` non-empty, `quantity` positive-finite, `unitCost` non-negative-finite, duplicates collapsed; `effectiveTo > effectiveFrom` | **A** |
| 10 | `bom_activation_claims` | `ProductionService.activateBom` / `archiveBom` | `BomActivationClaim` (not re-exported from `types/firebase/index.ts`) | none of its own — inherits `activateBom`'s `draft`-only + overlap checks | D |
| 11 | `work_centers` | `WorkCenterService.createWorkCenter` | `WorkCenter`, `…Create` | `requireNonNegative` on capacity/costPerHour/overheadRate/setupTimeMinutes/efficiency; `assertCodeAvailable` uniqueness | **A** |
| 12 | `production_routings` | `RoutingService.createRouting` | `ProductionRouting`, `…Create` | `requireStandardCost` per step; `effectiveTo > effectiveFrom` | **A** |
| 13 | `mrp_runs` | `MrpService.runMrp` | `MrpRun`, `MrpRunCreate` | capability gate only; every field computed | C |
| 14 | `mrp_results` | `MrpService.runMrp` | `MrpResult` | none — all values derived from BOM explosion / stock calc | C |
| 15 | `mrp_planned_orders` | `MrpService.runMrp`, `convertToRequisition` | `MrpPlannedOrder` | none at write time; number-allocation exhaustion asserted | C |
| 16 | `demand_forecasts` | `ForecastService.createForecast` | `DemandForecast`, `…Create` | `productId` non-empty, `quantity > 0`; forces `isActive: true` | **A** |
| 17 | `inspection_plans` | `InspectionPlanService.createPlan` | `InspectionPlan`, `…Create` | `name` non-empty, ≥1 check, each check needs a `parameter`, `percent` → 1–100, `fixed` → > 0 | **A** |
| 18 | `rfqs` | `ProcurementService.createRfq` | `Rfq`, `RfqCreate` | ≥1 line, ≥1 invited supplier, per-line `productId` + `quantity > 0` | **A** |
| 19 | `supplier_prices` | `SupplierPriceService.createPrice` **and** `ProcurementService.awardRfq` (`ctx.set` per line) | `SupplierPrice`, `…Create` | `createPrice`: `unitPrice > 0`, `effectiveTo > effectiveFrom`. **`awardRfq` validates nothing** — copies `item.unitPrice` from the awarded quote | **A** (see §3) |
| 20 | `quality_metrics` | **none** | `QualityMetric` exists | `COLLECTIONS.QUALITY_METRICS` has zero references in `src/`; nothing in `api/` writes it | **X** |
| 21 | `production_orders` | `ProductionService.createProductionOrder` | `ProductionOrder`, `…Create` | `quantity` positive-finite; BOM must exist, be `active`, same product; optional routing `active`, same product, effective window covers the order start date | **A** |
| 22 | `pick_lists` | `SalesService.createDelivery` (`ctx.set`) | `PickList` | none of its own — inherits `assertDeliveryWithinOrdered`, non-empty items, SO linkage/customer/warehouse match | D |
| 23 | `price_lists` | `PriceListService.createEntry` | `PriceListEntry`, `…Create` | `unitPrice > 0`, `effectiveTo > effectiveFrom`; forces `isActive: true` | **A** |
| 24 | `tax_codes` | inherited `BaseService.create` from `FinancialMastersPage` | `TaxCode`, `…Create` | **none in the service.** UI-only: code+name required, `rate >= 0`, `effectiveTo > effectiveFrom` | **A** (type-driven) |
| 25 | `cost_centers` | inherited `BaseService.create` from `FinancialMastersPage` | `CostCenter`, `…Create` | **none in the service.** UI-only: code+name required | **A** (type-driven) |
| 26 | `fx_revaluations` | `FxRevaluationService.run` | `FxRevaluation` | `autoPostEnabled` gate, gain/loss accounts configured, ≥1 open foreign balance, `requireOpenPeriod` (+ in-txn recheck), `resolveEntry` non-null | C |
| 27 | `fx_rates` | inherited `BaseService.create` from `FinancialMastersPage` | `FxRate`, `…Create` | **none in the service.** UI-only: base+target currencies, `rate > 0`, effective date | **A** (type-driven) |
| 28 | `dunning_notices` | `CustomerInvoiceService.recordDunningNotice` | `DunningNotice`, `…Create` | `channel ∈ {email,letter,call,visit,other}`, invoice exists and not `cancelled`/`draft`, `balance > 0.005`, `daysOverdue > 0` | **A** |
| 29 | `credit_notes` | `CreditNoteService.createCreditNote` | `CreditNote`, `…Create` | `counterpartyId` non-empty, `amount > 0`, reason non-empty, `direction ∈ {ar,ap}`, counterparty + invoice exist, invoice not `cancelled`/`draft`, counterparty matches, `amount + tax <= invoice.balance` (±0.005) | **A** |
| 30 | `accounts` | `AccountingService.createAccount` | `Account`, `…Create` | code uniqueness, parent must exist, child code prefixes parent code, child `accountType` matches parent, groups cannot allow posting, top-level accounts must be groups | **A** |
| 31 | `accounting_settings` | `AccountingSettingsService.saveSettings` (doc id `default`) | `AccountingSettings` | every value in `ACCOUNT_SETTING_FIELDS` is a trimmed string or null; each configured account id must exist, be active, not deleted, and be a posting leaf | **A** |
| 32 | `fiscal_periods` | `FiscalPeriodService.createPeriod` | `FiscalPeriod`, `…Create` | `endDate >= startDate`, no overlap with any existing period | **A** |
| 33 | `account_balances` | `AccountBalanceService.upsertBalances` / `upsertBalancesBatch` / `carryForward` | `AccountBalance` | no field validation (all values computed). Structural: read-capable `TransactionContext` required; composite id `${accountId}_${periodId}` | D |
| 34 | `bank_statements` | **none** | `BankStatement`, `…Create` | no service references `COLLECTIONS.BANK_STATEMENTS`; no `api/` writer | **X** |
| 35 | `bank_transactions` | **none** | `BankTransaction` | no service references `COLLECTIONS.BANK_TRANSACTIONS`; no `api/` writer | **X** |
| 36 | `depreciation_runs` | `DepreciationService.createRun` | `DepreciationRun`, `DepreciationRunCreate` | no input-field validation; lines computed by `calculateLines`. `postRun` adds `draft`-only, ≥1 line, period not already posted, no existing JE, `assertBalanced` | C |
| 37 | `notifications` | `NotificationService.send`, `NotificationFanout.deliverDirect`, `api/_lib/notifications.ts` (Admin SDK) | `Notification`, `…Create` | no field validation; forces `isRead: false`. `markAllAsRead` gates the *update* path, not create | **A** |
| 38 | `settings` | `SettingsService.saveGeneralSettings` (doc id `general`) | `GeneralSettings`, `…Update` | strips `undefined`; creates on first save with a default `companyName`, else merges | **A** |

**Tally: 23 A · 5 B/C computed-payload · 4 D internal · 3 X dead · 3 A-by-type-only.**

## 3. Findings that are real and worth acting on later

These are provable from source alone. None is fixed here, because every fix needs
executable rule verification (see §4).

1. **Three dead rules** (`quality_metrics`, `bank_statements`, `bank_transactions`).
   No writer exists on any path. A validator is a no-op today, but leaving a bare
   `hasPerm` on a provisioned collection means the *first* future writer inherits an
   unvalidated surface. Cheapest correct action: either write the type-driven
   validator now (cost: expressions) or delete the collection from `firestore.rules`
   (cost: a future migration). Both need rule execution to validate.

2. **Three rules where the only validation is in React.** `tax_codes`,
   `cost_centers`, `fx_rates` are created through the inherited
   `BaseService.create()` with a `FinancialMastersPage.tsx` form check as the sole
   guard. The service layer has none, so any non-UI client (a script, the Vercel API
   with the client SDK, a future mobile build) writes an unvalidated document. These
   are the highest value-per-expression of the 23 "A" rows because the fix is
   *type-driven* — the fields are few and stable.

3. **`supplier_prices` has two writers with different validation.** `createPrice`
   validates `unitPrice > 0` and the effective window; `ProcurementService.awardRfq`
   writes the same collection with **no** validation, copying `item.unitPrice` from
   the awarded quote. A rule mirroring only `createPrice`'s checks would be
   under-specified for the `awardRfq` payload, and a rule with a `hasOnly` allow-list
   must cover both. Any future validator has to be written against the union.

4. **Four "A-by-type-only" rows are only as good as the TS type.** `tax_codes`,
   `cost_centers`, `fx_rates` have no service validation, so the rule would be
   transcribing `TaxCodeCreate` rather than an enforced invariant. That is still a
   strict improvement over a bare capability check, but it is a *type* guarantee, not
   a *business* guarantee, and should be labelled as such when it lands.

## 4. Why no rule was changed

Three independent blockers, all of which need Firestore execution:

1. **Expression budget.** `firestore.rules` has already been over Firestore's
   1000-expression-per-commit ceiling once; the diff contains a comment recording
   that `request.resource.data.diff(resource.data).affectedKeys()` was being
   evaluated three times for a single sales-reservation write, and the fix was to
   thread the computed set through a helper. Any new validator adds expressions to a
   file that is at the limit. **The cost of a new validator cannot be measured
   without executing or deploying the ruleset.**

2. **The non-short-circuit hazard.** Recorded in the rules file itself and reproduced
   across `audit/a80`–`a82`, `a98`, `a100`–`a107`: this engine raises an *evaluation
   error* (fail-closed deny) rather than returning `false` when an absent key is
   dereferenced, and short-circuiting is only reliable for operands written directly
   in the rule expression — not inside a helper's return value, and not inside a
   parenthesised sub-group. A validator that must be *safe* when an optional key is
   absent has to be written in that specific style, and getting it wrong converts
   legitimate writes into denials that look like application bugs.

3. **The 39 already-validated create rules are the executable proof of the pattern.**
   `validProductSchema`, `validQualityInspectionSchema`, `validJournalEntrySchema`,
   `validAssetSchema` and the rest exist and are exercised by
   `src/services/__tests__/SecurityRules.test.ts`. They are the template. Copying it
   correctly for a new collection still requires running the suite to confirm the
   service's real payload passes — which is exactly the Firestore execution that is
   disabled.

Per the standing instruction, **no speculative rule change was made.**

## 5. Recommended order when execution is available

1. The three **X** rules — decide provision-or-delete. Cheapest, and removes surface.
2. The three **A-by-type-only** rules (`tax_codes`, `cost_centics`, `fx_rates`) —
   fewest fields, most exposed, and the UI-only validation is the real finding.
3. The 20 **A** rules with real service validation — mechanical transcription,
   one collection per commit, each with a negative test in `SecurityRules.test.ts`.
4. `supplier_prices` — write the validator against the union of both writers first.
5. The 5 **B/C** computed-payload rules — capture a real payload dump, then decide
   per collection whether a `hasOnly` allow-list is safe.
6. The 4 **D** internal collections — leave alone unless the client can reach an
   interesting state on its own.

---

## 6. Offline closeout (2026-09-27)

### 6.1 Final classification of all 38 — the decision actually taken

Per the four criteria for a safe offline change:

1. no legitimate writer would be rejected,
2. the validator exactly matches an existing persisted payload contract,
3. no dynamic or cross-document behaviour is required,
4. no emulator/Firestore execution is needed to establish safety.

| # | Collection | Verdict | Safe offline rule change? | Why |
|---:|---|:---:|:---:|---|
| 1 | `stock_transfers` | B | **No** | write payload is a derived side-effect of a two-phase flow |
| 2 | `purchase_requisitions` | A | No | needs execution to prove the real payload passes |
| 3 | `purchase_orders` | A | No | same |
| 4 | `goods_receipts` | A | No | landed-cost/tolerance rules interact with the PO read |
| 5 | `blanket_orders` | A | No | same |
| 6 | `stocktakes` | A | No | same |
| 7 | `stock_bin_balances` | D | **No — leave alone** | internal to putaway/pick/move transactions |
| 8 | `purchase_returns` | A | No | same |
| 9 | `boms` | A | No | same |
| 10 | `bom_activation_claims` | D | **No — leave alone** | internal ledger of `activateBom` |
| 11 | `work_centers` | A | No | same |
| 12 | `production_routings` | A | No | same |
| 13 | `mrp_runs` | C | **No** | fully computed payload; `hasOnly` breaks on the next field |
| 14 | `mrp_results` | C | **No** | same |
| 15 | `mrp_planned_orders` | C | **No** | same |
| 16 | `demand_forecasts` | A | No | same |
| 17 | `inspection_plans` | A | No | same |
| 18 | `rfqs` | A | No | same |
| 19 | `supplier_prices` | A | **No** | two writers with different validation — see §6.3 |
| 20 | `quality_metrics` | **X** | **No** | see §6.2 |
| 21 | `production_orders` | A | No | same |
| 22 | `pick_lists` | D | **No — leave alone** | side-effect of `createDelivery` |
| 23 | `price_lists` | A | No | same |
| 24 | `tax_codes` | A (type-only) | No | same |
| 25 | `cost_centers` | A (type-only) | No | same |
| 26 | `fx_revaluations` | C | **No** | derived from open balances |
| 27 | `fx_rates` | A (type-only) | No | same |
| 28 | `dunning_notices` | A | No | same |
| 29 | `credit_notes` | A | No | same |
| 30 | `accounts` | A | No | same |
| 31 | `accounting_settings` | A | No | same |
| 32 | `fiscal_periods` | A | No | same |
| 33 | `account_balances` | D | **No — leave alone** | computed denormalised cache |
| 34 | `bank_statements` | **X** | **No** | see §6.2 |
| 35 | `bank_transactions` | **X** | **No** | see §6.2 |
| 36 | `depreciation_runs` | C | **No** | lines computed by `calculateLines` |
| 37 | `notifications` | A | No | same |
| 38 | `settings` | A | No | same |

**Result: 0 of 38 rules were changed.** Criterion 4 is the binding constraint for
every **A** row: proving a validator does not reject a legitimate write requires
running the rule against the service's actual payload, and that is the Firestore
execution this phase is forbidden to perform. The **A** verdict means "a rule-side
mirror is mechanically derivable *once execution is available*", not "safe to write
blind".

The **C** and **D** rows fail on their own merits, independent of execution.

### 6.2 The three dead rules — proven dead, deliberately NOT removed

Exhaustive whole-repo search (not naming-based) for `quality_metrics`,
`bank_statements`, `bank_transactions`:

- **Writers in `src/services`, `src/hooks`, `src/modules`:** none. `COLLECTIONS.*`
  for all three has **zero** references outside the constants file itself.
- **Writers in `api/` (firebase-admin):** none. The complete `.collection()` write
  inventory is `users`, `roles`, `audit_logs`, `notifications` only.
- **Writers in `scripts/`:** only a **delete**-only `:batchWrite` in
  `wipe-sweep-data.mjs` (`DELETE_TIERS`); the other hits are read-only.
- **Cloud Functions / workers / cron:** no such directory exists; the single
  workflow file's only Firestore step is the emulator rules test.
- **UI writers:** no page, form, or `useMutation` creates any of the three.
- **Test/fixture writers:** none. `firestoreRulesCoverage.test.ts` only *reads*
  `firestore.rules` as text.
- **Git history:** `quality_metrics` never had a writer. `bank_statements` /
  `bank_transactions` **did** — `BankReconciliationService` — removed deliberately
  in `e6b8c9a` ("remove bank reconciliation", 2026-09-24) together with its page,
  hook and route. Zero residual references.
- **Production corroboration:** the committed backup
  `backups/pre-sweep-wipe-2026-09-26…json` records **0 documents** in all three.

**They are conclusively dead — and the `match` blocks were still not removed.** The
reason is asymmetry of risk:

- A bare `hasPerm` on a collection with no writer and no documents is
  **unreachable**, so it is not a live exposure. It becomes one only if a future
  writer appears.
- Deleting the block is an **irreversible deployed-authorization change that cannot
  be verified offline**. If a single document exists that the backup did not
  capture, the deploy locks it out with no client path to read it back.
- The types are still present, and the bank-reconciliation feature was removed only
  **three days** ago. A re-implementation would hit a confusing default-deny
  instead of an explicit allowance.

So this is recorded as a recommendation with the exact mechanical steps, not taken
blind. Note the coupling a future change must respect:
`firestoreRulesCoverage.test.ts:111-115` fails if a `match` block exists for a
collection absent from `src/constants/collections.ts`, so removal requires editing
`firestore.rules`, `src/constants/collections.ts` **and** `scripts/check-indexes.mjs`
in one change.

Also recorded: `docs/app-audit.md` claimed `quality_metrics` was written by
"AnalyticsService + QualityService". **False** — both only `import type` the summary
shape. Corrected offline (no Firestore needed), together with the two bank
collections, which were missing from the orphaned-collections table entirely.

### 6.3 `supplier_prices` / `awardRfq` — an application defect, fixed offline

This was the one place where a real defect was provable and fixable with no
Firestore access.

`ProcurementService.awardRfq` persisted a `supplier_prices` document per awarded
line with `unitPrice` taken from a non-null-asserted `Map.get()` and **no
validation at all**. The only guard was a *presence* check ("missing a price").

`SupplierPriceService.createPrice` does check `unitPrice > 0` — but it is **dead
code**: `awardRfq` is the only production writer to `supplier_prices`, and the
`supplier_prices` create rule is a bare `hasPerm('procurement:write')` with no field
validation. So the `> 0` invariant was enforced at **zero** of the three layers on
the path that actually runs.

`submitQuote` does validate `unitPrice > 0`, but only transitively: `firestore.rules`
permits a `procurement:write` holder to update a `sent` RFQ in place
(`prevStatus('sent') && newStatus('sent')`), and that branch checks only the status
pair — not `quotes[].lines[].unitPrice`. A client write can therefore inject a
non-positive quote that `awardRfq` would then persist.

**Fix applied** (`src/services/ProcurementService.ts`, `awardRfq`): re-assert
positivity inside the existing per-line loop, reusing the predicate and semantics
already present at `SupplierPriceService.createPrice:12` and `submitQuote:2294`.
No new business rule, nothing new persisted, no rules change, and it throws before
the transaction opens.

**Regression test** added to `RfqPricing.test.ts`: plants a hostile quote the way
the rules-permitted in-place rewrite would, asserts the award rejects, and asserts
**nothing was persisted** (no price history, RFQ still `sent`, no awarded PO id).
Proven non-vacuous: with the fix reverted the test fails, with it present it passes.

**Still not fixed, and it needs runtime verification:** hardening the `sent`-RFQ
update branch in `firestore.rules` to validate the quote lines. That is a rule
change and is blocked on the same grounds as every other rule change here.

---

## 7. Emulator execution of all 38 (2026-09-28) — `EMULATOR VERIFIED — NOT PRODUCTION VERIFIED`

**Environment.** `firebase emulators:exec --project demo-factory-erp --only firestore`,
host `127.0.0.1`. The CLI enforced the boundary itself: *"Detected demo project ID
`demo-factory-erp` ... attempts to access non-emulated services for this project will
fail."* No service-account file was read and no credential was passed to the rules
test environment. Deterministic teardown (exit 0). Port 8082 was used because 8081
was occupied by an unrelated local service; the harness reads
`FACTORY_ERP_EMULATOR_PORT` (default 8081).

**Result: 38/38 bare `create` rules — authorization ALLOW-with-permission and
DENY-without-permission, all as specified.** No rule deviated from its written
condition.

| Tranche | Count | How |
|---|---|---|
| Pre-existing suite | 10 | `stock_transfers`, `purchase_requisitions`, `purchase_orders`, `goods_receipts`, `boms`, `bom_activation_claims`, `production_orders`, `fiscal_periods`, `notifications`, `settings` |
| Financial (added) | 11 | `accounts`, `accounting_settings`, `account_balances`, `fx_rates`, `fx_revaluations`, `cost_centers`, `tax_codes`, `bank_statements`, `bank_transactions`, `depreciation_runs`, `credit_notes` |
| Remaining (added) | 17 | `blanket_orders`, `purchase_returns`, `rfqs`, `supplier_prices`, `stocktakes`, `stock_bin_balances`, `work_centers`, `production_routings`, `mrp_runs`, `mrp_results`, `mrp_planned_orders`, `demand_forecasts`, `inspection_plans`, `quality_metrics`, `pick_lists`, `price_lists`, `dunning_notices` |

Coverage re-derived mechanically: 38 total, 10 via direct write assertions, 28 via the
SA-03 tranche tables, **0 unexecuted**.

**One fixture finding, recorded because it matters.** The first attempt at the
remaining tranche used `admin-role` as the permitted caller for every rule and
`inspection_plans` + `quality_metrics` were **denied**. This is **not** a rule
defect: the seeded `admin-role` permission list contains **no `quality:*` entry at
all**, so `admin-role` is not a cross-module superuser — quality is permissioned
separately via `quality-writer-role`. The tranche now selects the holder **per
permission**. Worth knowing operationally: an Admin cannot create inspection plans
or quality metrics without also holding `quality:write`.

### 7.1 Final SA-03 state: **A** — authorization is correct

**Verdict: A. The authorization is correct; the residual issue is only
payload-integrity hardening.**

Grounds, from execution rather than from theory:

- All 38 rules admitted a permitted caller and refused an unpermitted one. The
  permission gate is doing exactly what it says in every case.
- **No workflow or security defect was proven**, so `firestore.rules` was **not
  modified** in this pass. `git status --short firestore.rules` is empty.
- The rejected 39-call-site restructure was **not** performed.

**What is still open, and deliberately not asserted as a defect:** a bare `create`
rule accepts *any* payload from a permitted caller. Authorization is proven;
**payload integrity is not**, by design of the current rules. Hardening these would
mean adding schema validation to 38 create rules — a design change, not a
minimal fix, and therefore out of scope for this pass. This is now a
**characterisation with evidence**, rather than an untested suspicion.

### 7.2 Evidence boundary

`EMULATOR VERIFIED — NOT PRODUCTION VERIFIED`. Emulator rule evaluation can differ
from the managed production service, and no rule has been executed against
production. The production-runtime status of SA-03 is unchanged:
`BLOCKED — REQUIRES REAL FIRESTORE`.
