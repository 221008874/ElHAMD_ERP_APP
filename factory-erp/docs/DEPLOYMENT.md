# ELHAMD ERP — Deployment notes

## Vercel

### Serverless functions
Eight endpoints under `api/`. The Hobby plan allows 12, so there is headroom for
four more. `api/_lib/` is underscore-prefixed and therefore not routed.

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

To finish the rollout:

1. Deploy as-is and exercise the app with the console open. Watch for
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

The current policy is a backstop, not a hard boundary. The Markdown surface in
`src/modules/help/pages/UserManualPage.tsx` renders through `react-markdown`
**without** `rehype-raw`, so raw HTML is escaped by default, and its single
`dangerouslySetInnerHTML` is a static CSS literal with no interpolation. Both are
safe today; the policy is what keeps them safe if that ever changes.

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
