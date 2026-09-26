# Document Store Runbook (GitHub-backed, Vercel Hobby)

UI → `POST /api/documents/upload`, `POST /api/documents/delete`,
`GET /api/documents/download` → GitHub Contents API
(`api.github.com/repos/{OWNER}/{REPO}/contents/...`).
Firestore `documents` holds metadata only (`repositoryPath`, soft-delete);
the bytes live in the repo. Role gating: `documents:read` / `documents:write`
**plus the read permission of the record the file is attached to**
(`api/lib/document-access.ts`), via `api/lib/auth.ts` (Firebase ID token →
401/403, never 500 on auth). See "Cross-permission gating" below.

## Branch pin: `main` is hardcoded (locked decision)

`upload.ts:125`, `delete.ts:102` send `branch: 'main'`. There is no
`GITHUB_BRANCH` env. Renaming the repo default branch requires a code change
in both handlers + redeploy. `.env.example` records this; do not "fix" by
reading the default branch at runtime (adds a round-trip to every call).

## Token scope + rotation

- `GITHUB_TOKEN` needs **contents:read+write on `{OWNER}/{REPO}` only**
  (fine-grained PAT recommended; classic `repo` scope also works but is wider).
  No webhook/admin/workflow scopes. Same token serves upload (PUT),
  download (GET raw), delete (GET-sha → DELETE).
- Missing `GITHUB_TOKEN`/`GITHUB_OWNER`/`GITHUB_REPO` → `500 Server
  configuration error` (all three handlers). This is env misconfiguration,
  not an auth failure — check Vercel env, not the client session.
- Rotation: create new token → set `GITHUB_TOKEN` in Vercel (Production +
  Preview as needed) → redeploy or wait for next deploy → verify with the
  smoke checklist below → revoke the old token. There is no grace window:
  old token dies at revocation; in-flight uploads fail loudly (502 with
  `upstreamStatus: 401`).

## Size limits (Hobby)

- Vercel Hobby caps request bodies at ~4.5 MB. Base64 inflates ~37%, so
  `MAX_FILE_SIZE_MB = 3` (`upload.ts:16`) arrives as ~4.1 MB — just under
  the ceiling. Files over the cap die at the platform (before the handler)
  with a non-JSON error — the client surfaces the status code
  (`DocumentService` + `UsersPage` both `.catch()` non-JSON bodies).
- Do not raise toward 10 on Hobby. On Pro, raise `MAX_FILE_SIZE_MB` and
  keep the 1.37 headroom factor in `MAX_BASE64_LENGTH`.
- Allowed types: allowlist in `upload.ts:19-26` (images, pdf, office,
  text/csv, zip). Anything else → 400 before touching GitHub.

## Known limitations (accepted, Hobby scope)

- Double-base64 + full-file buffering each hop (client → function → GitHub
  → back). ~37% overhead per hop; no streaming (Contents API is JSON).
- Delete is GET-sha → DELETE (TOCTOU: concurrent deletes of the same path
  can 422 on a stale sha; client retries the whole delete; Firestore
  soft-delete only runs after GitHub confirms, and a 404 on lookup is
  treated as success/idempotent `200 {success:true}`).
- Upstream failures return `502 {error, upstreamStatus}` and log
  `x-github-request-id` server-side — 401 vs 403/429 vs 404/422 are
  distinguishable in function logs. Never expose the token or raw upstream
  body to the client.
- Path safety: `repositoryPath = {module}/{referenceType}/{referenceId}/{ts}-{safeName}`
  with `SAFE_*` regexes + `..` rejection in all three handlers.

## Cross-permission gating

`documents:read` / `documents:write` answer "may this user handle files at
all", not "may this user see *this* file". An attachment is filed under
`<module>/<referenceType>/<referenceId>/`, so the endpoint resolves that
reference and requires the read permission of the record behind it:

| Reference | Required in addition to `documents:read` / `documents:write` |
|---|---|
| `product` / `customer` / `supplier` | `products:read` / `customers:read` / `suppliers:read`, and the record must exist on upload (404) |
| `inspection` | `quality:read` |
| `order` | `production:read` or `sales:read` — resolved by looking the id up in `production_orders` and `sales_orders`, so a sales attachment never needs production access and vice versa |
| `general` (no linked record) | the module's read permission: `quality`, `production`, `procurement`, `sales`, `inventory`. `general` and `master-data` add nothing |

- `referenceId: 'general'` is the "not linked" sentinel the upload form sends
  for its optional reference picker; it is never resolved against a collection.
- `download` / `delete` do **not** require the record to still exist: a file may
  outlive its record, and refusing then would strand the only remaining copy of
  the bytes. `upload` does require it (404 `Referenced record not found`).
- A module or reference type outside the map requires nothing extra. That is not
  a bypass: a stored path always carries the namespace it was uploaded under, so
  a file written into `quality/` can only ever be addressed as `quality/...`.
- Deactivating a role now revokes at this layer too (`api/lib/auth.ts` reads
  the role document and treats `isActive: false` as granting nothing), the same
  rule the Firestore helpers and the client `AuthorizationService` follow.
- Deleting a file is two writes in two systems (GitHub first, then the Firestore
  soft delete). If the second one fails, `DocumentService.deleteDocument` now
  throws, records a `delete-incomplete` audit entry naming the orphaned
  `repositoryPath`, and the UI keeps the dialog open with that message — a
  partial failure is visible and reconcilable instead of reported as success.

## Retention / GC stance (locked: no auto-GC)

- The repo **accumulates blobs forever** — deletes remove the path but git
  history retains the bytes. Firestore `softDeleteWithAudit` hides records
  from the UI; it does not purge history.
- No LFS, no scheduled purge. Rationale: audit trail beats storage savings
  at current volume; GC rewrites history and breaks `repositoryPath`
  addressing.
- Manual GC (only if repo size becomes a problem): `git filter-repo` /
  BFG on a mirror, force-push, rotate any tokens in history, then re-upload
  live documents (their SHAs change). Treat as a maintenance window, not a
  routine op.

## Accepted content and why

`mimeType` arrives from the client, so the allowlist alone proves nothing. Each
accepted type in `api/documents/upload.ts` therefore carries the bytes it must
start with (or, for `text/*`, a "no NUL, <5% control characters" rule), and the
decoded body is checked against it before anything is written.

| Type | Why it is (not) accepted |
|---|---|
| `image/jpeg`, `image/png`, `image/gif`, `image/webp`, `application/pdf`, `application/msword`, `application/vnd.ms-excel`, the OOXML word/sheet types, `application/zip` | Magic bytes checked; a `.png` that is really an HTML page is rejected |
| `text/plain`, `text/csv` | Must look like text; binary bytes declared as text are rejected |
| `image/svg+xml` | **Removed.** SVG is a scriptable document browsers render inline, so storing it turns the store into a stored-XSS host. Files committed before the removal are still downloadable, and `download` downgrades any active content type (`image/svg+xml`, `text/html`, `application/xhtml+xml`, xml, javascript) to `application/octet-stream` so the browser cannot execute them. |
| anything else | `400 File type not allowed` |

Enforced by `src/services/__tests__/apiDocumentsAccess.test.ts` (real bytes per
accepted type, plus a disguised one per rejected type).

## Governed document lifecycle

A stored document is a business record, so its metadata carries the governance
vocabulary its print path already claimed:

| Field | Meaning |
|---|---|
| `version` | `1` on upload, `+1` per replacement — no unversioned uploads |
| `retentionClass` | `transient` / `operational` / `statutory` / `permanent`; `permanent` may not carry an expiry |
| `expiresAt` | set only for a time-bound class |
| `signedBy` + `signedAt`, `approvedBy` + `approvedAt` | the signature / release approval, both required together and in that order (approval without a signature is rejected) |

`DocumentService` validates all of it (`documentLifecycleSchema`), stamps
`version: 1` + the retention class on every upload, and exposes
`setRetention` / `sign` / `approve`; `firestore.rules`
(`validDocumentSchema` / `validDocumentUpdate`) enforces the same shape, keeps
`repositoryPath` and the reference immutable, and refuses a re-signature by
somebody else. Documents written before the lifecycle fields existed may still
be soft-deleted, but cannot gain a half-written signature.

`documents` is now in `TRANSACTIONAL_COLLECTIONS` and `allow delete: if false`
in the rules: the bytes are already in the store's git history, so deleting the
metadata row would hide the attachment while leaving the file permanently
recoverable. The lifecycle ends in a soft delete.

## Document chain (unwired, deliberately hard to wire by accident)

`DocumentChainService` resolves links between business documents. It is not
imported by any page, and it is now built to stay that way until someone wants
it deliberately:

- **No singleton.** `createDocumentChainService(access)` must be given a
  permission policy, and the default policy denies everything. There is no
  `documentChainService` export to reach for.
- **Scoped to the caller.** Each chain type maps to a domain read permission
  (`CHAIN_TYPE_PERMISSIONS`). A type the caller cannot read is listed in
  `restrictedTypes`, which `DocumentChain.tsx` renders as "there are linked
  documents you may not see" — never as "nothing is linked".
- **Read failures are not empty results.** A failed read throws
  `DocumentChainReadError` (a permission denial used to be indistinguishable
  from "no linked documents").
- **Every reverse link is a targeted query.** The data source has no
  whole-collection read at all, and `scripts/check-read-budget.mjs` rule `M11`
  fails the build if one comes back.
- **The one edge that cannot be queried is reported, not faked.** A payment
  links to its invoices through `allocations[].invoiceId` — an array of maps,
  which Firestore cannot index. Answering "which payments settled this invoice?"
  used to mean downloading the whole `payments` collection per invoice (a Spark
  read-budget hazard plus silent truncation). It now appears in
  `unresolvedRelations` with the field that would have to be indexed first
  (e.g. a denormalized `allocatedInvoiceIds` on the payment), so nobody reads an
  absent edge as "nothing is linked".

## Vercel routing (functions-first)

- `vercel.json` rewrite is `/((?!api/).*) → /index.html` — `/api/*` never
  hits the SPA. Precedence relies on functions-before-rewrites; the
  negative lookahead makes it explicit rather than implicit.
- Security headers on `/api/*` (`nosniff`, `DENY`, `Referrer-Policy`,
  `Permissions-Policy`).

## Local dev for /api

`vite.config.ts` proxies `/api → http://localhost:3000`, where nothing
listens by default. Use `npm run dev:vercel` (`vercel dev`) to exercise
functions locally; plain `npm run dev` only serves the SPA (all `/api`
calls fail).

## Post-deploy smoke checklist

1. `GET /api/documents/download?path=x` without token → `401
   {error:'Unauthorized'}` (JSON, not HTML).
2. `POST /api/documents/upload` with >3 MB payload → `400 File too large`
   (or platform rejection — client must show status, not hang).
3. `GET /nonexistent-route` → `index.html` (SPA), content-type html.
4. `GET /api/users/...` without `FIREBASE_SERVICE_ACCOUNT` → `500 Server
   configuration error` — set the server-only env (never `VITE_`-prefixed).
5. Firebase console → Firestore → Indexes: every composite index declared in
   `firestore.indexes.json` (182 today) READY — see `docs/FIRESTORE-INDEXES.md`
   for what each shape serves — before relying on invoice/payment/
   inspection/work-order filter combos.
6. CI green: `tsc -b`, `tsc -p api/tsconfig.json`, `check-indexes.mjs`,
   `check-read-budget.mjs`, `vitest run`, the SecurityRules suite on the
   Firestore emulator, and `vite build` (`.github/workflows/ci.yml`).
