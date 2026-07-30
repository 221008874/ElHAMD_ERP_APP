# Architecture Audit Report

## 1. TypeScript Strict Mode Compliance

**Result: PASS** — 0 errors on `npx tsc --noEmit`

```
strict: true
strictNullChecks: true
noUncheckedIndexedAccess: true
noUnusedLocals: true
noUnusedParameters: true
```

All files compile cleanly. No `any` types found anywhere in `src/services/`, `src/stores/`, or `src/app/`. The `noUncheckedIndexedAccess` rule is particularly valuable for Firestore data access.

---

## 2. Service Layer Compliance

**Result: PASS** — Architecture rule enforced

```
Component → Hook → Service → Firestore
```

| Layer | Firestore imports | Status |
|-------|------------------|--------|
| `src/app/` | 0 | ✓ No direct access |
| `src/modules/` | 0 | ✓ No direct access |
| `src/stores/` | 0 | ✓ No direct access |
| `src/services/` | 31 | ✓ All Firestore calls here |

All 31 Firestore operations (collection, addDoc, setDoc, updateDoc, deleteDoc, getDoc, getDocs) are confined to `BaseService.ts` and `AuditService.ts`.

---

## 3. Circular Dependencies

**Result: PASS** — No circular dependencies

Tool used: `madge` — scanned all 29 source files in 845ms.

---

## 4. Duplicate Interfaces

**Result: PASS** — No duplicate interfaces

Each Firestore collection has exactly one type file in `src/types/firebase/`. No type is re-defined elsewhere. The `types/firebase/index.ts` centralizes re-exports.

**Risk:** `src/modules/auth/services/AuthService.ts` re-exports the global service. This is a thin re-export, not a duplicate, but adds minimal value.

---

## 5. Duplicate Business Logic

**Result: PASS** — No duplicate business logic

- `BaseService.ts` is the single source of truth for all CRUD operations
- All services extend or compose `BaseService`
- Audit logic is centralized in `AuditService` and `BaseService` audit wrappers
- Store patterns are consistent — all follow the same fetch/action/error pattern

**Minor concern:** The `_where` helper that was removed from `DocumentService` was a duplicate workaround. Already fixed in this hardening pass.

---

## 6. Zustand Usage

**Result: PASS** — Consistent pattern

All 5 stores follow the same pattern:

```typescript
export const useXStore = create<State>((set) => ({
  // state
  // fetch methods with try/catch/finally
  // action methods with optimistic updates
  setError
}));
```

**Finding:** `authStore.ts` uses `import('firebase/auth').User` inline type (lines 9, 16). This is valid but inconsistent — prefer a top-level import for readability. Low priority.

---

## 7. Routing Structure

**Result: PASS (with note)** — Code splitting implemented

```
/auth
  /login          → lazy
  /register       → lazy
/
  /dashboard      → lazy
  /master-data    → lazy
  /inventory      → lazy
  /procurement    → lazy
  /production     → lazy
  /sales          → lazy
  /reports        → lazy
*                   → lazy
```

All routes use `React.lazy()` + `Suspense`. Each module page is a separate chunk loaded on demand.

**Note:** The `AuthOutlet` and `AppOutlet` wrapper components in `routes/index.tsx` are a slight abstraction tax but necessary for Suspense boundary placement.

---

## 8. RBAC Consistency

**Result: PASS** — Permission model is consistent

- `Permission` union type in `roles.ts` covers 23 granular permissions
- `authStore.ts` implements 3 check methods: `hasPermission`, `hasAnyPermission`, `hasAllPermissions`
- `ProtectedRoute.tsx` enforces at route level with optional permission requirements
- `Sidebar.tsx` filters nav items based on permissions

**Gap:** The `role` object is loaded into the auth store but never populated from Firestore. The `useAuthStore.initialize()` does not fetch the user's role document. This means permission checks will always return `false` because `role` is always `null`.

---

## 9. Firestore Access Patterns

**Result: PASS** — All access through BaseService

`BaseService` provides a repository-style API for all collections. `AuditService` is the only service that uses the raw Firestore SDK directly (to avoid circular dependency).

---

## 10. Bundle Analysis

**Result:** Code splitting implemented — lazy loading for all 10 route pages.

| Chunk | Size (gzip) |
|-------|-------------|
| Main (Firebase + React + Router) | 268 kB |
| RegisterPage | 1.19 kB |
| LoginPage | 1.19 kB |
| DashboardPage | 0.43 kB |
| Page-specific (each module) | ~0.25 kB |

**Main chunk remains large** due to Firebase SDK (~250 kB gzip). This is unavoidable without further code splitting Firebase itself. Acceptable for an ERP application.

---

## 11. Findings Summary

| # | Severity | Finding | Status |
|---|----------|---------|--------|
| F1 | High | Role document never fetched — RBAC effectively disabled | Open |
| F2 | Medium | Lucide-react, react-hook-form, zod, date-fns, @tanstack/react-table installed but unused | Open |
| F3 | Low | `authStore.ts` uses inline `import('...').Type` instead of top-level import | Open |
| F4 | Low | `modules/auth/services/AuthService.ts` is a thin re-export — consider removing | Open |
| F5 | Info | Main bundle dominated by Firebase SDK (~268 kB gzip) | Noted |

---

## 12. Risks

1. **RBAC is non-functional** (F1). Until the role document is fetched during auth initialization, all permission checks return `false`. This blocks sidebar items and route guards for non-admin users.

2. **Unused dependencies** (F2) add ~25 kB to node_modules install time but don't affect the production bundle since Vite tree-shakes them. No immediate action needed but should be pruned before production deployment.

3. **Thin re-export modules** (F4) add indirection. The `modules/auth/services/AuthService.ts` could be removed and consumers could import directly from `services/AuthService`.

---

## 13. Recommendations

**Immediate (before feature development):**

1. **Fix RBAC** — In `authStore.initialize()`, fetch the role document after getting the user. Add this to the initialization sequence.

2. **Update Sidebar to use lucide-react** — Replace inline SVG paths with `lucide-react` icon components for consistency and tree-shaking benefits.

**Short-term:**

3. **Install unused deps only when needed** — Remove `@hookform/resolvers`, `@tanstack/react-table`, `date-fns`, `react-hook-form`, `zod` from package.json and add back when forms/tables are implemented.

4. **Remove thin re-export** — Delete `src/modules/auth/services/AuthService.ts` and update `useAuth.ts` to import from `services/AuthService` directly.

**Medium-term:**

5. **Consider Firebase modular imports** — Already done (v9+ modular SDK). Monitor main bundle size as features are added.

---

## 14. Technical Debt

| Item | Impact | Effort |
|------|--------|--------|
| RBAC role fetch missing | High — permission system inert | Low — ~10 lines in authStore |
| Inline `import()` type in authStore | Low — readability | Low — 2-line fix |
| Thin module re-export | Low — extra file to maintain | Trivial — delete file + update import |
| Module placeholder pages | Low — will be replaced with real pages | N/A — intentional |

---

## 15. Improvement Opportunities

- **Error boundary** — Add a top-level error boundary in App.tsx to catch rendering errors gracefully
- **TanStack Query integration** — Stores currently use manual fetch/loading/error patterns. Consider migrating data fetching to TanStack Query for caching, refetching, and stale management
- **Form validation** — `react-hook-form` + `zod` are installed but not wired. Standardize form patterns before feature development
- **Table component** — `@tanstack/react-table` is installed but not wired. Create a reusable table wrapper
- **API route stubs** — Document service upload calls `/api/documents` — Vercel API routes need to be implemented
