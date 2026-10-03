# Factory ERP (إدارة المصنع)

A bilingual (Arabic / English, RTL-first) web ERP for a sheet-metal factory: procurement, inventory, production, sales, accounting, and reporting on Google Firestore.

## Modules

- **Master data** — customers, suppliers, products, warehouses, categories
- **Procurement** — purchase orders, goods receipts, supplier invoices
- **Inventory** — stock levels, movements, reservations, adjustments, transfers
- **Production** — routings, BOMs, production orders, MRP suggested orders
- **Sales** — sales orders, deliveries, customer invoices
- **Accounting** — chart of accounts, journals, payments, aging (AR/AP), trial balance, balance sheet, income statement, cash flow, inventory valuation, fiscal periods
- **Documents** — file upload/download via a serverless `api/` layer stored in the repository
- **HR & Payroll** — employee records, daily attendance, payroll runs. An approved payroll run posts one journal entry atomically (Dr salary expense / Cr payroll payable, plus the employer's social-insurance share when a rate is configured)
- **Users & roles** — role-based access control (`*:read` / `*:write` / `*:post` style permissions), owner, admin, and operator seeding

## Tech Stack

- **Frontend**: React 19, TypeScript, Vite, React Router + TanStack Query/Table, Tailwind CSS v4
- **Backend**: Firebase (Firestore, Auth, Security Rules), Vercel serverless functions under `api/`
- **Testing**: Vitest (unit/integration), Playwright (e2e), Firestore emulator (security rules)

## Getting Started

```bash
npm install
npm run dev          # Vite dev server (default http://localhost:5173)
npm run dev:vercel   # Vite + Vercel dev for the api/ functions
```

### Required configuration

Firebase client config and the serverless functions rely on project-scoped env vars.
- App: Firebase config is initialized in `src/lib/firebase.ts` (see `VITE_FIREBASE_*` env vars, `.env.example`).
- Functions (`api/`): `FIREBASE_PROJECT_ID`, authentication via Firebase Admin Service Account (`FIREBASE_SERVICE_ACCOUNT`), plus `GITHUB_TOKEN`/repo vars for the documents feature.
- Firestore project binding: `.firebaserc` pins the default project; do not run `firebase use`/deploy against another project.

### Local emulator (security rules tests)

```bash
npx firebase emulators:start --only firestore --project demo-factory-erp
npm test src/services/__tests__/SecurityRules.test.ts
```

The rules suite auto-skips when no emulator is listening on port 8081.

## Scripts

| Script | Description |
| --- | --- |
| `npm run dev` | Vite dev server |
| `npm run dev:vercel` | Vite + Vercel functions locally |
| `npm run build` | Type-check (`tsc -b`) + production build |
| `npm run lint` | ESLint over `src/` and `scripts/` |
| `npm run test` | Vitest unit/integration suite |
| `npm run test:e2e` | Playwright e2e suite |
| `npm run seed:emulator` | Seed sample data into the emulator |

## Documentation

- **User guides** — see `docs/USER_GUIDE_EN.md` (English) and `docs/USER-GUIDE-AR.md` (Arabic); the in-app help screen mirrors these.
- **Security** — `docs/FIRESTORE-RULES.md` (rules inventory), `docs/security-test-report.md`, `docs/permission-matrix.md`
- **Architecture** — `docs/ARCHITECTURE_AUDIT.md`, `docs/IMPLEMENTATION-VERIFIED-ARCHITECTURE.md`, `docs/DOCUMENT-STORE.md`
- **Operations** — `docs/go-live-checklist.md`, `docs/backup-plan.md`, `docs/remaining-risks-report.md`

## CI

`.github/workflows/ci.yml` runs type-checking (app + `api/`), Firestore index validation, the Vitest suite, and the production build on every push. ESLint is not part of CI but is expected to stay clean locally.