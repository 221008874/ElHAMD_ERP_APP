# Document Export System — Current State Audit

**Date:** 2026-09-29 · **HEAD at audit:** `b8e2fa0`
**Scope:** every code path that produces a business document (CSV, XLSX, PDF, print).

This is a presentation-layer audit. No business logic, accounting calculation,
Firestore schema, permission, workflow or audit semantic is in scope, and none is
changed by the work that follows.

---

## 1. Headline finding

**There is no XLSX exporter and no PDF renderer in this repository.** No
`xlsx`/`exceljs`/`SheetJS` dependency, no `jspdf`/`pdfmake`/`pdf-lib`, no
`html2canvas`. Verified against `package.json` dependencies and devDependencies:

```
keys matching /xlsx|excel|pdf|print|jspdf|sheet|canvas/  ->  NONE
```

Consequences that shape the whole redesign:

| Requirement | Current reality |
|---|---|
| XLSX export | **Does not exist.** Only CSV exists. |
| PDF export | **Does not exist.** "PDF" is `window.print()` — a browser print dialog. The operator chooses "Save as PDF" themselves. |
| Arabic shaping in PDF | Handled by the browser's own text engine via the print pipeline, not by the app. |
| Metadata as separate sheet | **Impossible today** — CSV is a flat line format, so metadata is appended as extra lines *underneath the business rows*. This is exactly the defect in the brief. |
| Print area / repeating header / freeze panes / autofilter | **Not expressible in CSV.** These are spreadsheet-object features. |

The current export is: a BOM-prefixed CSV (so Excel reads Arabic), the business
rows, then the verification block appended as more lines. Every defect named in
the brief about metadata polluting the business table is a direct consequence of
CSV not being able to hold a second sheet.

---

## 2. Exported document types

23 `exportToCsv` call sites across 4 files. Every one is a **report** or a
**business document list**.

| # | Document type | Site | Meta / governed | Print path |
|---|---|---|---|---|
| 1 | دفتر الأستاذ العام (General Ledger) | `AccountingReportComponents.tsx:183` | plain `reportName` | `ReportsPage` |
| 2 | ميزان المراجعة (Trial Balance) | `AccountingReportComponents.tsx:273` | plain | `ReportsPage` |
| 3 | قائمة الدخل (Income Statement) | `AccountingReportComponents.tsx:339` | plain | `ReportsPage` |
| 4 | المركز المالي (Balance Sheet) | `AccountingReportComponents.tsx:400` | plain | `ReportsPage` |
| 5 | قائمة التدفقات النقدية (Cash Flow) | `AccountingReportComponents.tsx:481` | plain | `ReportsPage` |
| 6 | أعمار الديون المدينة (AR Aging) | `AccountingReportComponents.tsx:585` | plain | `ReportsPage` |
| 7 | أعمار الديون الدائنة (AP Aging) | `AccountingReportComponents.tsx:689` | plain | `ReportsPage` |
| 8 | تقييم المخزون (Inventory Valuation) | `AccountingReportComponents.tsx:778` | plain | `ReportsPage` |
| 9 | ملخص ضريبة القيمة المضافة (VAT Summary) | `AccountingReportComponents.tsx:835` | plain | `ReportsPage` |
| 10 | إشعار التحصيل (Dunning Notice data) | `AccountingReportComponents.tsx:908` | plain | `ReportsPage` |
| 11 | إعادة تقييم.Work / FX | `AccountingReportComponents.tsx:1038` | plain | `ReportsPage` |
| 12 | Inspection reports | `ReportsPage.tsx:272` | **governed** (`requireReportExportPermission`) | — |
| 13 | NCR reports | `ReportsPage.tsx:366` | governed | — |
| 14 | Planned orders (MRP) | `ReportsPage.tsx:502` | governed | — |
| 15 | Movement history | `ReportsPage.tsx:660` | governed | — |
| 16 | Deliveries (بضاعة صادرة) | `DeliveriesPage.tsx:398` | plain | `DocPrintDialog` |
| 17 | Sales Orders (أوامر بيع) | `SalesOrdersPage.tsx:535` | plain | `DocPrintDialog` |

### 2.1 Print-only (no file export)

| Document type | Site | Notes |
|---|---|---|
| Any `DocPrintDialog` formal document (delivery note, sales order print, QC report) | `src/components/feedback/DocPrintDialog.tsx` | 6 call sites; `window.print()` |
| User manual | `UserManualPage.tsx:451` | `window.print()`, not a business document |

### 2.2 Document types with NO export at all

Master data (products, customers, suppliers, warehouses, categories, locations),
stock levels, stock movements, purchase orders, requisitions, goods receipts,
supplier/customer invoices, BOMs, routings, work orders, production orders,
assets, maintenance, quality inspections, accounts, roles, users, audit log.

These are listed because the brief requires migrating **every applicable**
exporter. Most have no exporter today; the ones that do are the 17 above. Where
a table is exported via `PageTemplate`'s own CSV path rather than `exportToCsv`,
it is plain `exportToCsvSync` with no metadata and no identity.

---

## 3. Per-exporter record

### 3.1 CSV exporter — `src/lib/exportCsv.ts`

| Aspect | Current state |
|---|---|
| File | `src/lib/exportCsv.ts` |
| Document types | all 17 (via `exportToCsv` / `exportToCsvWithIdentity` / `exportToCsvSync`) |
| Format | CSV, `text/csv;charset=utf-8`, `\uFEFF` BOM prepended |
| Layout | line 1 = column header; lines 2..n = business rows; **then** verification lines appended |
| RTL support | **none.** Column order is LTR (first key leftmost). Arabic cell content is preserved only because of the BOM. |
| Metadata placement | **appended as trailing lines in the same column space** — `export_id:`, `generated_at_utc:`, `generated_by:`, `rows:`, `sha256:`, `verify:`. A spreadsheet reads these as more rows. This is the defect in the brief. |
| Verification/hash | `documentVerification.buildDocumentVerification`; SHA-256 over `payloadLines.join('\n')`, computed **before** the verification lines are appended, so the hash covers business rows only. **This is correct and must be preserved.** |
| Printability | CSV has no page model. Excel infers defaults; nothing is configured. |
| Shared infra | Yes — this *is* the shared infrastructure. |

`buildCsvRows` quotes every value and doubles embedded quotes. The BOM is what
makes Excel read the Arabic correctly; that behaviour must survive the move to
XLSX.

### 3.2 Print renderer — `src/components/feedback/DocPrintDialog.tsx`

| Aspect | Current state |
|---|---|
| File | `src/components/feedback/DocPrintDialog.tsx` (422 lines) |
| Document types | formal business documents (delivery notes, sales order print) |
| Format | DOM + `window.print()`; `src/index.css` has a `@media print` block |
| Layout | 210mm-wide sheet, RTL, `print:hidden` chrome, toolbar excluded from print |
| RTL support | **good.** `dir="rtl"` on the sheet; `<bdi dir="ltr">` isolates the export id and SHA-256 so the UBA cannot reorder them away from their Arabic labels. |
| Metadata placement | footer block + QR code, visually separated. Correct. |
| Verification/hash | `buildVerificationQrValue` encodes export id + hash into a QR; the footer states the audit relationship. |
| Printability | **monochrome-aware** — the QR frame is `border-black/30 bg-white text-black` specifically for B&W. The strongest existing example of a monochrome-safe system. |
| Shared infra | Partial — its own layout, does not share with CSV. |

### 3.3 Reports module wrapper — `src/modules/reports/services/reportExport.ts`

Sets `requireReportExportPermission: true` so the server enforces
`reports:read` + `reports:export` on `POST /api/reports/export`. Thin; no layout.

### 3.4 Server audit endpoints

| File | Role |
|---|---|
| `api/exports/record.ts` | Records a non-report export audit. Requires `documents:read` **or** the report pair. Rate limited 30/min. |
| `api/reports/export.ts` | Records a report export. Requires `reports:read` + `reports:export`. **No rate limit** (fixed separately in this work). |
| `api/_lib/exportAudit.ts` | Validates the audit payload, writes the row, and records `rowCount`/`sha256` **as self-attested by the client**. |

---

## 4. Shared infrastructure vs custom

| Concern | Current state |
|---|---|
| Factory identity | `documentVerification.getCompanyIdentity()` reads `settings/general` → `{name, nameEn, taxId, address, phone, email}`. **Single source, already correct. There is no logo field, and none is invented here.** |
| Generator identity | `getCurrentIdentity()` → `{displayName, email, role}` from the auth store. Single source. |
| Export id / timestamp / hash | `documentVerification.ts`. Single source. |
| Audit round trip | `documentVerification.recordExportAudit` → one of two endpoints. Single source. **Fail-closed**: a refused audit means no file is written. Correct, and preserved. |
| Column definitions | **Duplicated per call site** — each exporter re-declares `{key,label}[]` inline. No shared table model. |
| Business data assembly | Duplicated per call site: each exporter maps its own query result into row objects. |
| Number/date formatting | **None.** Each exporter passes raw `r.entryDate.toISOString().slice(0,10)` and raw numbers; `String(val)` in `buildCsvRows`. |
| Totals | Not in the export at all; only in the on-screen table. |
| RTL | Not a concern of the exporter — it does not exist. |
| Page setup | Does not exist. |

**Conclusion: there is one shared vertical (identity → hash → audit → file) and
no shared horizontal (model → columns → format → render).** The brief's
`BusinessReportData → CanonicalDocumentModel → renderers` shape is exactly the
missing half, and building it is the fix rather than a refactor of something
equivalent.

---

## 5. Verification contract (must not change)

`src/lib/documentVerification.ts` and its test suite define the contract:

1. SHA-256 is computed over `payloadLines.join('\n')` — the **business rows only**,
   computed **before** the verification block is appended.
2. The same business data therefore produces the same hash. Timestamps, export
   ids, company name and role are all outside the hashed input.
3. The audit row is written server-side with the verified uid (the audit rule
   requires `userId == request.auth.uid`).
4. Export is **fail-closed**: if the audit round trip fails, no file is produced.
5. The footer wording is `لا يُعتبر هذا المستند صحيحاً ما لم يطابق hash SHA-256 المدوّن في سجل التدقيق`
   — "not considered valid unless the SHA-256 matches the one recorded in the
   audit log".

Point 5 is **factually accurate today** and stays accurate: a row really is
written with that hash, and `api/_lib/exportAudit.ts` stores it. The redesign
must carry the statement forward **only** for formats that still go through
`recordExportAudit` first. Any path that skips the audit must not print the
claim. This is the constraint the brief calls "keep verification wording precise".

### 5.1 What the hash may not cover

The brief is explicit, and it matches the existing contract:

- NOT the XLSX XML (zip container, ordering and timestamps are not deterministic)
- NOT the PDF byte stream
- NOT anything generated after hashing (export id, `generatedAt`, company block)
- NOT layout metadata (column widths, print area, page setup)

So the canonical input is a **deterministic serialisation of the business
dataset** — header labels + one line per business row — and the renderers
consume that same model. Concretely, the canonical string for the example in the
brief is:

```
رقم الحساب,الحساب,رقم القيد,التاريخ,البيان,المصدر,نوع المستند,مدين,دائن,الرصيد
1141,المواد الخام,JE-000024,2026-09-28,GR-000013 - Probe Widget (10 × 20),procurement,purchase_receipt,200,0,200
2110,حسابات الدفع,JE-000024,2026-09-28,Goods Receipt GR-000013 - Probe Supplier,procurement,purchase_receipt,0,200,-200
```

---

## 6. Monochrome printability — current state

| Element | Status |
|---|---|
| DocPrintDialog QR + verification block | **Monochrome-safe by design** (`bg-white text-black border-black/30`). |
| `StatusBadge` | Uses Tailwind colour scales (emerald/amber/red/…). **Colour-only** — a 14-status badge in grayscale is indistinguishable from its neighbours. Must not be used as the sole differentiator in any export. |
| Table headers in reports | `text-muted-foreground` on white. Low-contrast in grayscale at small sizes. |
| Totals | On-screen only; bold text with no rule. Exports carry no totals at all today. |
| Section rules | `border-b` on thead — survives grayscale. |
| Any chart | None in exports. |

---

## 7. Responsive export UI — current state

| Surface | 320–430px behaviour |
|---|---|
| `DocPrintDialog` toolbar | Already fixed: `flex-wrap` + `min-w-0` on the title, because at 320px the heading previously pushed "طباعة"/"إغلاق" off the sheet. |
| `ExportCsvButton` | Icon button; verify it does not overflow. |
| `ReportsPage` export controls | 12 report tabs; needs checking at 320–430px. |
| Export result feedback | Toast (`surfaceError`) via the `ToastProvider` mounted in `AppLayout`. |

---

## 8. Defects to fix, prioritised

| ID | Severity | Defect | Root cause |
|---|---|---|---|
| X-01 | **Critical** | No XLSX exporter at all. Metadata cannot be separated from business rows. | No dependency, no model. |
| X-02 | **Critical** | No PDF renderer. "PDF" is a browser print dialog, so page size, orientation, page numbers and repeated headers are not under the app's control. | No dependency. |
| X-03 | **Critical** | Metadata is appended as trailing CSV lines, indistinguishable from business rows. | CSV has one flat column space. |
| X-04 | **High** | No page setup at all: no print area, no repeating header, no orientation, no fit-to-width, no margins, no header/footer. | CSV has no page model. |
| X-05 | **High** | No number/date/currency formatting. Raw `String(value)`; dates as ISO slices. | No shared formatter. |
| X-06 | **High** | Totals are not exported. A financial report's total row exists on screen and is absent from the file. | Per-call-site assembly. |
| X-07 | **High** | RTL is not handled: LTR column order, no `sheetView.rightToLeft`, no per-cell direction. | CSV. |
| X-08 | **Medium** | Column definitions and row mapping are duplicated across 23 call sites. | No shared model. |
| X-09 | **Medium** | `StatusBadge` is colour-only — unusable in grayscale. | Colour scale. |
| X-10 | **Medium** | `api/reports/export.ts` has no rate limit while its sibling has one. | Missing call. |
| X-11 | **Low** | No totals styling that survives grayscale (needs bold + rule, not just colour). | n/a |

---

## 9. Design decisions taken (recorded before implementation)

1. **XLSX** via `exceljs` — the only mature browser-side writer that supports
   `sheetView.rightToLeft`, `printArea`, `printTitlesRow`, `autoFilter`, real
   number formats and frozen panes. `SheetJS` community edition is styling-poor.
2. **PDF** via `pdfmake` — vfs font embedding gives correct Arabic shaping,
   tables with `repeatHead`, page numbers via `pageNumber`/`totalPages`, and
   per-document orientation. Chosen over jsPDF (no shaping without a font engine)
   and over html2canvas (rasterised text, wrong for RTL and for B&W print).
3. **Arabic PDF font: IBM Plex Sans Arabic, one family for both scripts.**

   Two constraints were measured, not assumed:

   - **`.woff2` cannot be embedded in a PDF.** pdfmake/fontkit needs TrueType or
     OpenType. The ten `.woff2` subsets already in `public/fonts` are web-only.
     `IBMPlexSansArabic-{Regular,Bold}.ttf` are therefore vendored alongside
     them (static instances, OFL).
   - **A single family must cover Arabic *and* Latin.** Measured cmap coverage
     (1032 codepoints) for both weights:

     | Probe | IBM Plex Sans Arabic | Noto Naskh Arabic |
     |---|---|---|
     | Arabic letters | complete | complete |
     | Arabic-Indic digits | complete | complete |
     | Latin A–Z a–z | **complete** | **all 52 missing** |
     | ASCII digits + symbols | **complete** | 24 missing |
     | Currency `$ € £ ¥ ₺` | **complete** | **all 5 missing** |

     Noto Naskh Arabic was fetched first and rejected: it has no Latin letters
     and no currency symbols, so a mixed document (`JE-000024`,
     `purchase_receipt`, `200,00`) would render blanks unless every Latin run
     were split into a separately-fonted span. IBM Plex Sans Arabic needs none of
     that, and it is the typeface the web UI already self-hosts, so the printed
     document matches the screen exactly. (The only uncovered codepoint is
     `U+0009` TAB, which is never rendered.)
4. **One model, three renderers**: `CanonicalDocumentModel` is built once from
   `BusinessReportData`; XLSX, PDF and print each consume it. A fix to the
   dataset affects all three by construction.
5. **Verification wording preserved verbatim** and re-used from
   `documentVerification.ts`, so there is exactly one statement in the codebase
   and it remains true.
6. **No logo invented.** `GeneralSettings` has no logo field; the identity
   renders as a text-based ELHAMD header until one is configured, and adding a
   field is out of scope (schema change).
7. **CSV is retained** as a format alongside XLSX and PDF. It is the cheapest
   machine-readable output and several call sites may want it; it becomes a third
   renderer over the same model, with its metadata block clearly fenced.
