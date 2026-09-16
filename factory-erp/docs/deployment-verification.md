# Deployment Verification

## Vercel Configuration

| Item | Status | Details |
|------|--------|---------|
| `vercel.json` | ✅ Exists | SPA fallback `/((?!api/).*)` → `/index.html` (excludes `/api/*` so functions always win), Vite framework, `dist/` output |
| Build command | `npm run build` | Calls `tsc -b && tsc -p api/tsconfig.json && vite build` (app + functions typechecked) |
| Install command | `npm install` | Default |
| SPA fallback | ✅ `/((?!api/).*)` → `/index.html` | Required for React Router; `/api/*` excluded by negative lookahead |
| Local `/api` | `npm run dev:vercel` | `vercel dev` — plain `vite` proxies `/api` → `:3000` with nothing listening |

## Environment Variables

| Variable | `.env` | `.env.example` | Required by |
|----------|--------|----------------|-------------|
| `VITE_FIREBASE_API_KEY` | ✅ Set | ✅ Listed | `src/lib/firebase.ts` |
| `VITE_FIREBASE_AUTH_DOMAIN` | ✅ Set | ✅ Listed | `src/lib/firebase.ts` |
| `VITE_FIREBASE_PROJECT_ID` | ✅ Set | ✅ Listed | `src/lib/firebase.ts` |
| `VITE_FIREBASE_STORAGE_BUCKET` | ✅ Set | ✅ Listed | `src/lib/firebase.ts` |
| `FIREBASE_SERVICE_ACCOUNT` (server-only) | ❓ Check Vercel | ✅ Listed | `api/lib/auth.ts`, `api/users/*.ts` — absent ⇒ 500 on user APIs |
| `VITE_FIREBASE_MESSAGING_SENDER_ID` | ✅ Set | ✅ Listed | `src/lib/firebase.ts` |
| `VITE_FIREBASE_APP_ID` | ✅ Set | ✅ Listed | `src/lib/firebase.ts` |
| `VITE_USE_EMULATORS` | ✅ `false` | ✅ Listed | `src/lib/firebase.ts` (dev only) |
| `GITHUB_TOKEN` | ❌ Not set | ✅ Listed | `api/documents/*.ts` |
| `GITHUB_OWNER` | ❌ Not set | ✅ Listed | `api/documents/*.ts` |
| `GITHUB_REPO` | ❌ Not set | ✅ Listed | `api/documents/*.ts` |

## Firebase Configuration

| Item | Status | Details |
|------|--------|---------|
| `firebase.json` | ✅ Created | `{ firestore: { rules, indexes } }` — ready to deploy |
| `.firebaserc` | ❌ **MISSING** | Links project to `elhamd-erp` Firebase project |
| `src/lib/firebase.ts` | ✅ Exists | Reads all VITE_* env vars, emulator support in DEV |

## Firestore Rules

| Item | Status | Details |
|------|--------|---------|
| `firestore.rules` file | ✅ Exists | 352 lines, full RBAC with 39 permissions |
| Deployed to Firebase | ❌ **Not deployed** | No `firebase.json` means `firebase deploy --only firestore:rules` won't work |
| Manual deploy path | ⚠️ Possible | Can paste into Firebase Console → Firestore → Rules tab |

## Firestore Indexes

| Item | Status | Details |
|------|--------|---------|
| `firestore.indexes.json` file | ✅ Exists | 35 composite indexes across 17 collection groups |
| Deployed to Firebase | ❌ **Not deployed** | Same blocker as rules — no `firebase.json` |
| JSON validity | ⚠️ Comments present | Uses `//` comments — valid for Firebase CLI, invalid for strict JSON parsers |
| Docs alignment | ⚠️ Partial | `docs/FIRESTORE-INDEXES.md` lists indexes not in the JSON file |

## Role Seed Data

| Item | Status | Details |
|------|--------|---------|
| `firestore-seed/role-seed.json` | ✅ Exists | 7 roles with full permissions |
| Seed script | ❌ **Missing** | No `.ts` or `.js` file to load seed into Firestore |
| `docs/ROLE-SEEDING.md` | ✅ Exists | Documents how to manually seed |

## CI/CD

| Item | Status |
|------|--------|
| GitHub Actions | ❌ **Not configured** |
| Deploy npm script | ❌ **Not configured** |
| Docker | ❌ Not applicable (Vite SPA) |

---

## Issues That Would Prevent Deployment

### ✅ Resolved Critical Issues

All 4 critical blockers identified in Sprint 4 have been fixed:

1. **`firebase.json`** — Created at project root with rules + indexes references. ✅
2. **Audit log rules** — `firestore.rules:321` changed from `allow create: if false` to `allow create: if hasPerm('audit:read')`. ✅
3. **API authentication** — `api/documents/upload.ts`, `delete.ts`, `download.ts` now call `verifyAuth()` from `api/lib/auth.ts`, which verifies Firebase ID tokens via `firebase-admin`. Client-side `DocumentService.ts` passes `Authorization: Bearer <token>` headers. ✅
4. **`.env` committed** — `.env`, `.env.local`, `.env.production` added to `.gitignore`. ✅

Additionally, the following behavioral bugs were fixed:
- **`completeDelivery` decrements inventory** — SalesService now resolves stock level IDs per item, checks sufficient stock, decrements quantity/availableQuantity, and creates movement records.
- **Production self-approval guard** — `ProductionService.createProductionOrder` now stores `createdBy: ctx.userId` (from auth context), not user-supplied data.
- **Partial-receipt per-product comparison** — `postGoodsReceipt` replaced aggregate sum with per-product `Map<productId, totalReceived>`.
- **GR creation validates PO status** — `createGoodsReceipt` rejects unless PO is `sent` or `partially_received`.
- **Production startDate preserved** — `startProduction` no longer overwrites the user's planned start date.

### 🟡 High (fix soon after launch)

5. **GITHUB_* env vars not set** — Document upload/download/delete features will fail at runtime because `GITHUB_TOKEN`, `GITHUB_OWNER`, `GITHUB_REPO` are not configured. If document storage is not needed at launch, the API routes should be disabled or protected.
    - Token needs `contents:read+write` on exactly `{OWNER}/{REPO}`; broader/SSO-missing tokens fail opaquely as 502.
    - Storage branch is hardcoded to `main` in `api/documents/upload.ts` + `delete.ts` (no `GITHUB_BRANCH` override by design).
    - Upload cap is 3 MB client + server (Vercel Hobby ~4.5 MB body ceiling; base64 inflates ~37%). On Pro, raise both caps together.

6. **No seed execution mechanism** — Roles must be manually seeded via Firebase Console or a one-time script. No automated way to bootstrap the system.

7. **No CI/CD pipeline** — No automated deploy on push. Manual `vercel --prod` deploy required.
