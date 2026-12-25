# Document Export System — Final Report

**Date:** 2026-09-29 · **Base commit:** `b8e2fa0` · **Status:** complete, uncommitted
**Audit:** [`DOCUMENT-EXPORT-AUDIT.md`](./DOCUMENT-EXPORT-AUDIT.md)

No business logic, accounting calculation, Firestore schema, permission rule,
workflow or source dataset was changed. This work is presentation and
export-integrity only.

---

## 1. What was delivered

A single shared pipeline, replacing 18 duplicated ad-hoc CSV exporters:

```
BusinessReportData  ──►  CanonicalDocumentModel  ──►  XLSX  (business + معلومات التصدير)
        │                            │             ──►  PDF   (A4, repeatHead, page N of M)
        │                            │             ──►  Print (A4 via named @page, thead repeat)
        │                            │             ──►  CSV   (fenced metadata block)
        │                            │
        └────────────────────────────┴──► canonical business data ──► SHA-256 ──► audit (fail-closed)
```

A call site now declares *what* a document contains. No call site declares a
format. That is why one dataset produces four correct renditions, and why a
formatting fix reaches all of them at once.

### New module — `src/lib/document/` (14 files, ~2 600 lines)

| File | Role |
|---|---|
| `model.ts` | `CanonicalDocumentModel`, locale-independent formatters, totals derivation, `canonicalHashInput`, type inference |
| `identity.ts` | `FactoryDocumentIdentity` — one identity block, derived from `documentVerification` |
| `theme.ts` | Greyscale-only palette, RTL alignment mapping, number formats, page geometry |
| `renderXlsx.ts` | Two-sheet XLSX with full print setup |
| `renderPdf.ts` | pdfmake document definition + lazy font registration |
| `DocumentPrintSheet.tsx` | Print sheet over the same model |
| `DocumentPrintDialog.tsx` | Print preview dialog |
| `exportDocument.ts` | Orchestrator: `prepareGovernedExport` (gate) + `exportBusinessDocument` |
| `legacy.ts` | Migration seam for the old `{rows, columns, filename, meta}` shape |
| `renderXlsx.test.ts` / `renderPdf.test.ts` / `exportDocument.test.ts` / `documentUi.test.tsx` / `model.test.ts` | 64 new tests |

### Migrated — all 18 production call sites

| Module | Sites |
|---|---|
| `AccountingReportComponents.tsx` (general ledger, trial balance, income statement, balance sheet, cash flow, AR aging, AP aging, inventory valuation, VAT, dunning, FX revaluation) | 11 |
| `ReportsPage.tsx` (stock levels, inspections, NCR, MRP, movement history) | 5 |
| `DeliveriesPage.tsx`, `SalesOrdersPage.tsx` | 2 |

Every one now offers **Excel / PDF / CSV / print** instead of CSV only. The
reports module's permission gate is applied centrally in `toGovernedReportData`,
so no report can forget `requireReportExportPermission: true`.

---

## 2. Two decisions made from measurement, not assumption

### 2.1 `exceljs`, not SheetJS
Only exceljs supports `sheetView.rightToLeft`, `printArea`, `printTitlesRow`,
`autoFilter` over a bounded range, and real number formats. The last of these is
what makes the metadata/business separation possible at all.

### 2.2 The PDF font — one family, proven by glyph coverage

`pdfmake` needs TrueType; the ten `.woff2` subsets already in `public/fonts` are
web-only and **cannot** be embedded in a PDF. `IBMPlexSansArabic-{Regular,Bold}.ttf`
were vendored (static instances, OFL).

The first candidate was **rejected on measurement**. Measured cmap coverage:

| Probe | IBM Plex Sans Arabic | Noto Naskh Arabic |
|---|---|---|
| Arabic letters | complete | complete |
| Arabic-Indic digits | complete | complete |
| Latin A–Z a–z | **complete** | **all 52 missing** |
| ASCII digits + symbols | **complete** | 24 missing |
| Currency `$ € £ ¥ ₺` | **complete** | **all 5 missing** |

Noto Naskh Arabic has no Latin letters and no currency symbols, so a mixed
document (`JE-000024`, `purchase_receipt`, `1,234.56`) would render blanks
unless every Latin run were split into a separately-fonted span. IBM Plex Sans
Arabic needs none of that and is the typeface the web UI already self-hosts, so
the printed document matches the screen. Both weights are fetched once per
session and cached; the fonts are self-hosted, so no CSP exception was needed.

Fonts are registered through pdfmake 0.3's `addVirtualFileSystem` + `addFonts`,
whose API differs from 0.2 (it has no `.vfs`, no `.createPdf` export, and
`createPdf()` returns an `OutputDocumentBrowser`). That was established by
running the real library, not from documentation.

---

## 3. Defects found and fixed

### 3.1 Critical — the ones the brief predicted

| ID | Defect | Fix |
|---|---|---|
| X-01 | No XLSX exporter at all | `renderXlsx.ts` |
| X-02 | No PDF renderer; "PDF" was `window.print()` | `renderPdf.ts` |
| X-03 | Export metadata appended as trailing CSV lines, indistinguishable from data rows | Metadata moved to a dedicated `معلومات التصدير` sheet (XLSX) / a fenced block (CSV) |
| X-04 | No page setup at all | A4, orientation, fit-to-width, print area, repeating header row, margins, footer with page numbers |
| X-05 | No number/date formatting (`String(value)`) | Locale-independent formatters; numeric columns are real numbers with `#,##0.00` |
| X-06 | Totals never exported | Derived per column, or supplied explicitly |
| X-07 | No RTL in exports | `sheetView.rightToLeft`, per-cell direction, RTL-safe alignment, reversed PDF column order |
| X-08 | Column/row definitions duplicated 18× | One model |
| X-10 | `api/reports/export.ts` format list had no `xlsx` | `EXPORT_FORMATS` now includes `xlsx` — **without this every XLSX export would have been refused by its own audit gate** |

### 3.2 The `Rows: 3` mismatch in the brief — root-caused and fixed

The brief's example states two business rows while its metadata claimed
`Rows: 3`. That is not a data error; it is a code defect.
`buildDocumentVerification` published `payloadLines.length` as `rowCount`, and the
hashed payload legitimately includes the column-header line — so a 2-row report
published 3, contradicting its own audit row.

`rowCount` is now passed explicitly (`buildDocumentVerification` gained an
optional override), and the canonical model publishes `rowCount` = number of
**data** rows. Regression-tested both ways.

### 3.3 A hash-integrity bug found by a test I wrote

The canonical encoding separates columns with U+001F, but a value containing
`\n` could still inject a **line** break: one cell holding `"a\nb"` serialised
identically to two cells holding `"a"` and `"b"`, so two different documents
would share one SHA-256. Cell values are now backslash-escaped, making the
encoding injective. Asserted directly.

### 3.4 Two RTL defects found only by looking at the output

These are why the visual check was not optional. Both are invisible to unit
tests and jsdom:

| Defect | Rendered as | Cause | Fix |
|---|---|---|---|
| Detached minus sign | `12,500.00-` | A minus sign is bidi-**neutral**, so in an RTL paragraph the sign detaches from the digits. A credit balance reads as a debit. | Numeric cells wrapped in `<bdi dir="ltr">` |
| Mirrored brackets | `>m@user.example<` | `<` / `>` are bidi-**mirrored** characters, so the browser swapped them | Generator line uses a middle dot (no mirrored form) |

A third bug was introduced by the first fix and caught on the second render
pass: the totals row began echoing the first data row's values for
non-aggregated columns. All three now have regression tests.

### 3.5 Pre-existing breakage repaired (blocked the required build gate)

Not caused by this work, but `npm run build` could not pass with them present:

- `PurchaseOrderForm.tsx`, `RequisitionForm.tsx`, `QualityDashboardPage.tsx` — a
  JSX comment placed **inside** a `.map()`/ternary return created a second
  expression: a hard JSX syntax error. Moved out.
- `apiExportAudit.test.ts` asserted `xlsx` was an *invalid* format. `xlsx` is
  valid by design now, so the unknown-format case was changed to `docx` /
  `xlsx.exe` and a test was added asserting all four pipeline formats are accepted.
- `AuditLogsPage.pagination.test.tsx` matched a single text node that a prior
  bidi fix had split across a `<bdi>`. Updated, and the LTR isolate is now asserted.

---

## 4. Document design — second pass

The first pass was functionally correct but read poorly: the letterhead, title,
subtitle, metadata and table cells were all near the same size, the factory's
identity was a run-on bullet-separated line, and an eight-line `snake_case` audit
dump sat under every table. It was machine output wearing a document's clothes.

The redesign encodes an explicit descent, shared by all three renderers through
`theme.ts` (`typeScale`, `rhythm`) and `chrome.ts`:

| Rank | Block | Size | Content |
|---|---|---|---|
| 1 | **Letterhead** | 18pt | Factory name, right; contact (address / phone / email) one per line, left; strong rule |
| 2 | **Title** | 15pt | The document's own name, centred, with subtitle |
| 3 | **Facts** | 7/9pt | Period, filters, **who issued it** and **when** — label above value |
| 4 | **Data** | 9pt | The table, with a totals row |
| 5 | **Proof** | 7pt | One discreet line: status, export id, full SHA-256, the audit claim, small QR |

Two decisions worth stating:

- **Attribution moved up.** Author and issue date are facts about the document,
  so they belong in the title block, where a formal document puts them — not
  buried in a machine-readable footer.
- **Integrity moved down and shrank.** The full 64-character hash is still
  printed, because truncating it would make the audit claim impossible to check
  by hand. It is now one small monospace line instead of a block, and the verbose
  `snake_case` keys live only on the `معلومات التصدير` sheet.

Also fixed in this pass: the tax/CR number keeps its label instead of floating
bare, the QR caption no longer repeats the status text beside it, the letterhead
stacks below `sm` (side by side, a long Arabic company name was breaking across
four lines at 320px), and a wide table scrolls in the on-screen preview while
still printing at full width.

Verified visually across all five families in colour, greyscale and at 320px.
Six new tests lock the hierarchy in (size descent, labelled registration,
attribution placement, the discreet footer, the scroll override, the stacking).

---

## 5. Monochrome printability

`theme.ts` contains **no hue** — every colour is a pure grey, and a test asserts
`R === G === B` for every fill in a generated workbook and every style in the PDF
definition. Status is expressed structurally (fill, weight, and a `statusMark`
text token), never by colour. Verified visually: all five document families stay
fully legible under `filter: grayscale(1)`.

Rules are drawn in solid ink rather than a tinted fill, because a 10% grey
disappears on a worn toner cartridge.

---

## 6. Verification

| Check | Result |
|---|---|
| `npx tsc -b --force` | **0 errors** |
| `npx tsc -p api/tsconfig.json` | **0 errors** |
| `npx eslint` (all export files) | **clean** |
| `npm run build` | **succeeds** |
| `npx vitest run --project unit` | **239 files / 2 879 tests, all pass** |
| `npx vitest run --project emulator` | **2 files / 446 tests, all pass** |
| New export tests | **70** (was 0) |
| Visual: 5 families × colour / greyscale / 320px | **done, defects fixed** |
| Real XLSX round-trip (write → read back) | **passes** |
| Real PDF generation (pdfmake + embedded TTF, 5 pages) | **passes** |

### Emulator tests

Run with the repo's safety gate explicitly opened
(`FACTORY_ERP_ALLOW_FIRESTORE_IO=1`), as approved. The Firestore emulator reads
its port from `firebase.json`, and **8081 was already occupied by an unrelated
TLS-requiring Java service** (the same stray listener noted in earlier sessions).
Rather than kill an unknown process, the emulator was started on 8181 with a
temporary config outside the repo, and the tests were pointed at it with
`FACTORY_ERP_EMULATOR_PORT=8181` (a variable the tests already read). 446/446
passed. The emulator was then stopped, the temporary config deleted, and the
process on 8081 left untouched. No repository file was modified to achieve this.

### Bundle impact

The two heavy renderers are dynamically imported and land in **their own lazy
chunks**, so neither enters the main bundle:

```
index-*.js               585.20 kB   (unchanged pre-existing size)
DocumentExportMenu-*.js   26.40 kB
exceljs.min-*.js         929.91 kB   lazy
pdfmake-*.js             972.94 kB   lazy
```

The `>500 kB` warning is pre-existing and refers to the main chunk only.

---

## 7. The verification contract, preserved

- SHA-256 is computed over the **canonical business data only** — column header
  plus one line per data row — and **never** over the XLSX XML, the PDF bytes,
  the layout, the export id, or anything minted after hashing.
- The audit round trip is the server-side authorization check and remains
  **fail-closed**: a refused audit produces no file, and the print path goes
  through the same gate via `prepareGovernedExport`.
- The verification sentence remains a single constant, and it is printed only by
  paths that have already recorded an audit row — so the claim stays true.

---

## 8. Known limitations

1. **PDF was not screenshotted as an image.** There is no PDF rasteriser in this
   environment. The PDF is verified structurally (definition assertions) and by
   real generation (valid `%PDF-`, embedded font, correct page count). The print
   sheet, which shares the model and the greyscale palette, was screenshotted.
2. **One pre-existing lint error remains**, in a file this work does not touch:
   `src/modules/master-data/pages/ProductsPage.tsx:126` — `categoryLabelOf` is
   unused, and the `categoryMap` it consumes is used nowhere else, so removing it
   cascades into code outside this task's scope. Left for its owner, as agreed.
3. **No logo.** `GeneralSettings` has no logo field, so the letterhead is
   text-based. Adding one is a schema change and was out of scope. Nothing is
   invented in its place.
4. **Formal-document printing** (`DocPrintDialog`, used for delivery notes and
   sales-order print) still renders its own key/value layout rather than the
   canonical model. It shares the identity, hash, audit and verification pieces,
   but not the report table. Migrating it is a follow-up.
5. **Nothing is committed or pushed**, as instructed.

---

## 9. Reproduction of the visual check

The harness was temporary and has been removed. To repeat it: render
`DocumentPrintSheet` for one document per family via
`react-dom/server` → `renderToStaticMarkup`, wrap in a page that links the built
`dist/assets/*.css`, then screenshot with Playwright in colour and under
`html { filter: grayscale(1) }`.
