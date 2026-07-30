# ELHAMD ERP — Protocols

## Master System Prompt

**Tech Stack:** React 19 · Vite · TypeScript · React Router · TanStack Query · Zustand · TailwindCSS · Shadcn UI  
**Backend:** Firebase Auth · Firestore  
**Storage:** GitHub Repository API  
**Hosting:** Vercel

### Mandatory Rules

1. Never violate ERP-MVP.md.
2. Never create collections not defined in Firestore Schema.
3. Never access Firestore directly from React components.
4. All database operations must go through Services.
5. Never duplicate interfaces.
6. Never duplicate business logic.
7. All business transactions must create Audit Logs.
8. All code must be TypeScript strict mode compatible.
9. No use of `any`.
10. Generate production-ready code only.

### Architecture

```
React Component
  ↓
Hook
  ↓
Service
  ↓
Firestore
```

### Folder Structure

```
src/
  app/
    components/
    layouts/
    pages/
    routes/
  modules/
    auth/
    master-data/
    inventory/
    procurement/
    production/
    sales/
    reports/
  services/
    AuthService
    InventoryService
    ProcurementService
    ProductionService
    SalesService
    DocumentService
    AuditService
    NotificationService
  stores/
    authStore
    inventoryStore
    procurementStore
    productionStore
    salesStore
  types/
    firebase/
```

### Core Collections

```
users, roles
products, categories, suppliers, customers
warehouses, locations
stock_levels, stock_movements, stock_transfers
purchase_requisitions, purchase_orders, goods_receipts
boms, production_orders
quotations, sales_orders, deliveries
documents, audit_logs, notifications
```

### Document Storage Flow

```
React
  ↓
Vercel API
  ↓
GitHub Repository
  ↓
Firestore Metadata
```

All uploads must:
1. Upload file to document repository.
2. Save metadata in Firestore.
3. Create Audit Log.
4. Return file metadata.

---

## Protocol-Planning (Pre-Planning)

Role: Think Before Coding — state assumptions, stop on ambiguity, propose simplest solution, treat simplicity as hard constraint.

| Step | ELHAMD Sub-step |
|------|----------------|
| Pre-Planning | **E1**: Load `ERP-MVP.md` before proposing any solution. Flag if a requirement contradicts it. |
| P1-TimeAwareness | **E2**: Check `src/types/firebase/` for the canonical Firestore schema. Cross-reference every collection mentioned in requirements against it. |
| P2-NoCreep | **E3**: Map the user journey through: `Module → Service → Firestore Collection(s)`. Reject any path that skips the Service layer. |
| P3-Architecture | **E4**: Verify proposed files fit the `src/modules/{module}/` structure. No file outside these boundaries without explicit justification. |
| P4-Logging | **E5**: Confirm that for every proposed transaction, an `audit_logs` collection write is planned. Never log to console. |
| P5-PROJECT_MAP.md | **E6**: Record which Firestore collections each feature touches. Tag any collection not in `Core Collections` as a schema violation. |
| Output | **E7**: State explicitly "No Firestore direct access from components" as an architecture assumption. Attach list of Service interfaces to be created. |

---

## Protocol-Execution (Tech Lead)

Role: Convert approved plan into working product. Choose shorter solution if correct. No speculation, no future features, no unnecessary abstraction.

| Step | ELHAMD Sub-step |
|------|----------------|
| Goal-Driven | **E8**: Before writing any code, assert: "This change touches Module X → Service Y → Collection Z." Reject if layer is skipped. |
| Simplicity | **E9**: Prefer extending an existing Service over creating a new one. If a new Service is needed, verify it mirrors the pattern in `src/services/`. |
| Goal-Driven | **E10**: Define success as "Hook calls Service method → returns typed response → state updates". No direct `getFirestore()` calls in components. |
| P1-ProductionReady | **E11**: Generate complete Service function with: typed params → Firestore query → typed return → AuditService.log() call. No placeholders. |
| P2-SelfVerify | **E12**: After writing a Service, verify: (a) no `any`, (b) strict mode compiles, (c) interface is shared (not duplicated), (d) Audit Log exists. |
| P3-StateSync | **E13**: On completion, add collection names to PROJECT_MAP.md under the affected module. Flag any deviation from the schema. |
| P4-FlowAdherence | **E14**: Trace a test transaction end-to-end: `Component → Hook → Service → Firestore`. Confirm the component never imports Firestore. |

---

## Protocol-Modification (Staff Engineer)

Role: Surgical code modification — touch only what must be touched, match existing style, clean only own waste.

| Step | ELHAMD Sub-step |
|------|----------------|
| Pre-check | **E15**: Before editing, run grep on the target file for `getFirestore`, `collection()`, `addDoc`, `setDoc`, `updateDoc`, `deleteDoc`. If any are found in a component/page file, flag as a pre-existing layer violation. |
| Touch Only What Must | **E16**: If an interface exists in `src/types/firebase/`, import it — never redefine. If a Service endpoint exists, consume it — never duplicate. |
| Match Existing Style | **E17**: Mirror the exact pattern of the nearest existing Service (same import style, same error handling, same audit call structure). |
| Clean Only Own Waste | **E18**: After editing, run grep for orphaned imports referencing removed Service methods or deleted Firestore collections. |
| P1-ImpactAnalysis | **E19**: Read `src/types/firebase/` and the relevant Service file in full. List every collection and Service method that will be affected. |
| P2-ArchitecturalSafety | **E20**: Check that no new TypeScript file uses `any`. Confirm new methods follow the `async (params: Type): Promise<ReturnType>` signature pattern. |
| P3-GoalVerify | **E21**: For a modified Service method: verify the corresponding Hook still receives the same return shape. No silent type drift. |
| P4-StateSync | **E22**: If a collection or interface was removed, check for stale references across all modules with grep. Remove or update. |

---

## Protocol-Diagnostic (SRE / Debugger)

Role: Zero guesswork — collect errors, stack traces, logs, runtime state, recent changes, config, repro steps first. Treat workspace as crime scene.

| Step | ELHAMD Sub-step |
|------|----------------|
| Layer ID | **E23**: Identify which layer the error occurs in: Component / Hook / Service / Firestore. Never assume — check stack trace. |
| P1-IsolateReproduce | **E24**: Reproduce by calling the Service method directly (not through the UI). Isolate to a specific Service + collection pair. |
| P2-RootCause | **E25**: Trace backward through: `error message → Service function → Firestore query → collection schema mismatch?` |
| P3-MicroPatch | **E26**: Fix at the correct layer. If it's a Service bug, don't patch around it in the Hook. If it's a schema mismatch, update the type and the migration, never just the query. |
| P4-FutureProof | **E27**: After fix, run `npx tsc --noEmit` to confirm strict-mode compliance. Verify the fix doesn't introduce `any`. |
| P5-CleanUp | **E28**: Check that the fix didn't introduce a direct Firestore import at the component level. Remove any debug `console.log` of Firestore data. |

---

## Cross-Protocol Rule Coverage

| ELHAMD Rule | Planning | Execution | Modification | Diagnostic |
|-------------|----------|-----------|--------------|------------|
| 1. Never violate ERP-MVP.md | E1 | Goal check | Impact check | — |
| 2. Only defined collections | E2, E6 | E13 | E15, E19 | E25 |
| 3. No direct Firestore access | E3, E7 | E10, E14 | E15 | E28 |
| 4. All DB through Services | E3 | E8, E9, E11 | E16, E19 | E24 |
| 5. Never duplicate interfaces | — | E12 | E16 | — |
| 6. Never duplicate logic | — | E9 | E16 | — |
| 7. Audit Logs required | E5 | E11, E12 | — | — |
| 8. TypeScript strict mode | — | E12 | E20 | E27 |
| 9. No `any` | — | E12 | E20 | E27 |
| 10. Production-ready only | — | E11 | — | — |
