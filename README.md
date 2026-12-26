# ELHAMD ERP — repository layout

This repository has **one application source tree**: [`factory-erp/`](factory-erp/).
Vercel deploys that directory (`rootDirectory: factory-erp`, `vercel.json` inside it),
CI runs there, and all app commands are run from there.

```bash
cd factory-erp
npm ci
npm run dev          # local dev
npm run build        # tsc -b + api typecheck + vite build
npm run lint
npm test             # unit suite (4972 tests)
```

Files kept at the repository root are shared infrastructure, not app source:

| Path | Purpose |
|---|---|
| `firebase.json`, `firestore.rules`, `firestore.indexes.json`, `.firebaserc` | Firebase CLI rules/indexes/emulator config (`firebase deploy --only firestore` from the root). Identical copies also live in `factory-erp/` for emulator runs from that directory. |
| `.github/workflows/ci.yml` | CI; job `defaults.run.working-directory: factory-erp`. |
| `.github/workflows/rules-drift.yml` | Scheduled deployed-rules drift check against `factory-erp/scripts/check-deployed-rules.mjs`. |
| `.vercel/project.json` | Local Vercel CLI link to the `el-hamd-erp-app` canonical project. |

> Do not recreate a second `src/` or `package.json` at the repository root.
> Operational artifacts (`audit/`, `screens/`, `general/`, `procurement/`, `production/`, `backups/`) are kept at the root as historical evidence and are not part of the build.
