# Document Store Runbook (GitHub-backed, Vercel Hobby)

UI → `POST /api/documents/upload`, `POST /api/documents/delete`,
`GET /api/documents/download` → GitHub Contents API
(`api.github.com/repos/{OWNER}/{REPO}/contents/...`).
Firestore `documents` holds metadata only (`repositoryPath`, soft-delete);
the bytes live in the repo. Role gating: `documents:read` / `documents:write`
via `api/lib/auth.ts` (Firebase ID token → 401/403, never 500 on auth).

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
5. Firebase console → Firestore → Indexes: all 107 composite indexes READY
   (see `docs/FIRESTORE-INDEXES.md`) before relying on invoice/payment/
   inspection/work-order filter combos.
6. CI green: `tsc -b`, `tsc -p api/tsconfig.json`, `vitest run`, `vite build`
   (`.github/workflows/ci.yml`, incl. indexes drift gate).
