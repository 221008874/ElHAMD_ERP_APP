# ELHAMD ERP — Deployment notes

## Vercel

### Canonical project (2026-12-26)

**`factory-erp`** (`prj_VVXCWZ5ad8FBVOlOoJgjs1gK9PIR`) is the single authoritative
Vercel project. It builds from the **repository root** using the root
`vercel.json` (`buildCommand: cd factory-erp && npm run build`,
`outputDirectory: factory-erp/dist`), runs **Node 24.x**, and deploys all
**11** serverless functions under `api/` (including `api/users/reset-password`).

- Canonical aliases (both registered as production domains of `factory-erp`):
  `https://el-hamd-erp-app.vercel.app` and
  `https://factory-erp-iota.vercel.app`. Git pushes to `main` auto-deploy
  `factory-erp` and attach both aliases.
- Node is pinned via `engines.node: "24.x"` in both `package.json` files and
  the project setting — a wider range (`>=24.0.0`) makes Vercel auto-upgrade
  to newer majors (26.x) and ignore the project setting on CLI deploys.
- The older `el-hamd-erp-app` project (`prj_sL2aKeGde9lfqdDR3cao1QELHM1i`)
  builds from root directory `factory-erp/` using the nested `vercel.json`
  (10 functions — missing `api/users/reset-password`). Its Git auto-deploy is
  disabled via `"git": { "deploymentEnabled": false }` in
  `factory-erp/vercel.json` so it cannot reclaim the shared alias or drift
  from the canonical build. Manual CLI deploys from `factory-erp/` still work.
- `factory-erp-recovery-20261224` was a 12/24 recovery scratch project with
  no Git connection; it is not part of the deployment path.
- Local `.vercel/project.json` at the repo root is linked to `factory-erp`,
  so `npx vercel deploy --prod` from `D:\factory-erp` targets the canonical
  project.

> Firestore rules and indexes are **not** deployed by Vercel — see "Firebase"
> below. Always run `firebase deploy --only firestore` after changing
> `firestore.rules` or `firestore.indexes.json`.

### Serverless functions
Eleven endpoints under `api/`. The Hobby plan allows 12, so there is headroom for
one more. `api/_lib/` is underscore-prefixed and therefore not routed.

### Security headers (`vercel.json`)

| Header | Scope | Note |
|---|---|---|
| `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy` | `/api/*` and `/*` | Emitted twice; Vercel dedupes with last-wins. Harmless. |
| `X-XSS-Protection: 1; mode=block` | `/api/*` | Deprecated and inert in all current browsers. |
| `Permissions-Policy: camera=(), microphone=(), geolocation=()` | **`/api/*` only** | See the warning below. |
| `Content-Security-Policy-Report-Only` | `/*` | See "CSP rollout" below. |
| `Cache-Control: no-cache, must-revalidate` | `/index.html` | See "Deploys and open tabs" below. |

> ⚠️ **Do not widen the `Permissions-Policy` header to `/(.*)`.** It is scoped to
> `/api/*` deliberately. The application **uses the camera** —
> `src/components/ux/ScanButton.tsx` calls
> `getUserMedia({ video: { facingMode: 'environment' } })` for barcode scanning.
> Applying `camera=()` to the document would silently break the scanner, and it
> would fail as a broken feature rather than as an error.

### CSP rollout

The Content-Security-Policy is deployed in **report-only** mode. It is inert: the
browser evaluates it, logs violations to the console, and blocks nothing.

`report-uri /api/security/csp-report` points the browser at a collector, so
violations are also logged server-side. Without it Chrome prints
*"a Report-Only policy without a report-uri directive nor a report-to directive …
cannot report violations"* — the reports exist only in the console of whoever
has devtools open. That is not a hypothetical gap: the missing font origins were
found exactly that way, by a human reading the console.

The collector is deliberately unauthenticated (a browser posts these without
credentials, so an authenticated collector would never receive anything),
rate-limited per IP, body-capped, and **write-only** — reports are logged, never
persisted to Firestore, so it cannot be used to inject documents.

To finish the rollout:

1. Deploy as report-only and exercise the app with the console open. Watch for
   violations. The current policy is deliberately permissive on `script-src`
   (`'unsafe-inline' 'unsafe-eval'`) because the Firebase SDK and the Vite build
   both need them.
2. Tighten `script-src` and `style-src` based on what you actually observed.
3. Rename the header to `Content-Security-Policy` (drop `-Report-Only`) only
   after a full pass over login, the dashboard, every lazy route, CSV/PDF export
   and printing.

**Never ship an unverified enforcing policy.** A wrong `connect-src` or
`worker-src` white-screens a Firebase app, because Firestore streams over
WebChannel and authenticates through `*.googleapis.com`.

The Markdown surface in `src/modules/help/pages/UserManualPage.tsx` renders
through `react-markdown` **without** `rehype-raw`, so raw HTML is escaped by
default, and its single `dangerouslySetInnerHTML` is a static CSS literal with no
interpolation. Both are safe today; the policy is what keeps them safe if that
ever changes.

### Fonts are self-hosted

The Arabic typeface (IBM Plex Sans Arabic) is served from `/public/fonts`, not
from `fonts.googleapis.com`. `public/fonts/index.css` declares ten `@font-face`
blocks — the `arabic` and `latin` subsets at weights 300–700, both required
because the app is `dir="rtl"` but also renders account codes and Latin
identifiers.

This was originally three `<link>` tags to Google. Nothing in the build, `tsc`, or
the test suite noticed; the first report of it was the CSP violations in the
console. Beyond the policy, it meant the app could not render its own font at all
if Google was unreachable — a real failure mode on a factory floor.

`/fonts/*` is served `immutable` for a year; the file names are content-stable,
so a rename is required to bust a cache.

Regenerate with `node audit/vendor-font.mjs` (requires network). The
`font-hosting-guard` offline audit guard fails the build if an external font host
reappears in `index.html`, a referenced file goes missing, the `latin` subset is
dropped, or a `.woff2` is not actually a woff2 payload.


### Deploys and open tabs

`index.html` is served `no-cache`, and the SPA rewrite excludes `/assets/`.

Previously a request for an `/assets/` file that no longer existed after a
redeploy fell through to the `index.html` rewrite and returned **HTTP 200 with
`Content-Type: text/html`** for a module script. The browser then failed with a
MIME error, and a user holding a tab open across a deploy saw a blank screen.

Now a missing asset 404s cleanly, which `src/app/components/RouteError.tsx`
already handles: it detects the chunk-load failure and performs a guarded
single-shot reload from `sessionStorage`.

## Firebase

`firebase.json` deploys `firestore.rules` and `firestore.indexes.json`. There is
**no hosting block** — hosting is Vercel's, so the two cannot conflict on
rewrites.

> ⚠️ **Rules and indexes are deployed by hand.** There is no `firebase deploy`
> workflow, so CI cannot detect drift between the repository and the live
> project. After changing either file, deploy it explicitly and re-run
> `node audit/static/fix-index-doc.mjs --check`.

`.firebaserc` pins `elhamd-erp-b755a`. Do not run `firebase use` elsewhere.

## CI

`.github/workflows/ci.yml` runs, in order: lint, both typechecks, index
validation, the index/read-budget guards, the offline audit guards, the
Firestore-free unit suite, the emulator security-rules suite, and the build.

Two of these steps were previously missing and are load-bearing:

- **The emulator step runs the whole `emulator` project, not a named file.**
  `vitest.config.ts` declares two files, and the step previously named only
  `SecurityRules.test.ts`. `SalesConfirm.rules.test.ts` is the regression guard
  for a bug that already reached production (a `reservationId` reference used
  outside the scope of its wildcard, which made the rules engine raise a
  Null-value error and denied the entire sales-order confirmation transaction).
- **`npm run lint` is a gate.** There is no formatter and no stylistic ESLint
  rule configured, so a clean lint is a deliberate signal.

## Firestore emulator

`npm run test:emulator` and the CI step both use port **8081**. If something else
holds 8081, set `FACTORY_ERP_EMULATOR_PORT` **and** point the emulator at the
same port, or the harness's own TCP probe will report "emulator up" against a
non-emulator service and produce meaningless results.
