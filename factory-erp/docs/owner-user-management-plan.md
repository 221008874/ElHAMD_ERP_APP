# Owner-Based User Management — Implementation Plan

**Date:** 2026-06-23

---

## 1. Architecture Impact Report

### 1.1 Current Architecture

```
Firebase Auth ─── custom claim: roleId ──→ roles/{roleId} document ──→ Permission[]
                                                          ↑
Frontend (React) ←── AuthorizationService ────────────────┘
     │
     ├── ProtectedRoute (checks permissions)
     ├── Sidebar (filters nav items by permission)
     └── Services (requirePermission before writes)
```

### 1.2 Changes Required

| Layer | Change | Impact |
|-------|--------|--------|
| **Permission type** | Add `'*'` wildcard to union type | All permission checks must handle `'*'` as "allow all" |
| **AuthorizationService** | `requirePermission`/`requireAny`/`requireAll` must treat `'*'` as pass | Backward-compatible (no callers change) |
| **AuthService** | Remove `register()` method | Registration becomes owner-only via Admin API |
| **Routes** | Remove `/auth/register` route | Public self-signup eliminated |
| **LoginPage** | Wire forgot-password button, remove register link | UI-only change |
| **Firestore rules** | `hasPerm()` must handle `'*'` wildcard | Rules re-deploy needed |
| **New: Settings module** | Users page, Profile page, Password page | New routes, new sidebar entries |
| **New: API endpoint** | `/api/admin/users` for Admin SDK operations | Requires `FIREBASE_SERVICE_ACCOUNT` env var |
| **Bootstrap script** | Update to create `owner` role | Existing `admin` role kept but renamed |

### 1.3 New Data Flow for User Creation

```
Owner (React form)
    → POST /api/admin/users (ID token in Authorization header)
    → Firebase Admin SDK: createUser() + setCustomUserClaims()
    → Firestore: users/{uid} document created
    → Response: { uid, email }
    → Owner sees user in list
```

---

## 2. Required Database Changes

### 2.1 New Role Document: `roles/owner`

```json
{
  "name": "Owner",
  "permissions": ["*"],
  "description": "ERP system owner — full access, can manage users",
  "isSystem": true
}
```

**Note:** The existing `roles/admin` document can remain. The `owner` role supersedes it but there's no conflict.

### 2.2 Updated Bootstrap Script

Change `scripts/bootstrap-admin.ts` to:

- Create `roles/owner` document (skip if exists)
- Assign custom claim `roleId: "owner"` to the specified user
- Rename file to `scripts/bootstrap-owner.ts` (or keep both)

---

## 3. Security Rule Changes

### 3.1 Wildcard Support in `hasPerm`

Current `firestore.rules` (line 19-21):
```javascript
function hasPerm(perm) {
  return isAuth() && roleDoc() != null && roleDoc().permissions.hasAny([perm]);
}
```

Updated:
```javascript
function hasPerm(perm) {
  return isAuth() && roleDoc() != null && (
    roleDoc().permissions.hasAny(['*']) || roleDoc().permissions.hasAny([perm])
  );
}
```

This ensures the owner role with `["*"]` passes any permission check.

### 3.2 Owner Account Protection

Add a rule preventing deletion of the owner's user document:

```javascript
match /users/{userId} {
  allow read: if isAuth() && (hasPerm('users:read') || isOwner('firebaseUid'));
  allow create: if hasPerm('users:write') || hasPerm('*');
  allow update: if hasPerm('users:write') || hasPerm('*');
  allow delete: if (hasPerm('users:delete') || hasPerm('*'))
    && resource.data.roleId != 'owner';  // prevent owner deletion
}
```

---

## 4. Service Layer Changes

### 4.1 `src/types/firebase/roles.ts` — Add Wildcard

```typescript
export type Permission =
  | '*'
  | 'users:read' | 'users:write' | 'users:delete'
  // ... all existing permissions unchanged ...
```

### 4.2 `src/services/AuthorizationService.ts` — Handle Wildcard

In `requirePermission` (line 90-101):
```typescript
static async requirePermission(permission: Permission): Promise<AuthorizationContext> {
  const ctx = await this.resolveAuthContext();
  if (ctx.permissions.includes('*') || ctx.permissions.includes(permission)) {
    return ctx;
  }
  throw new AuthorizationError(...);
}
```

Same pattern in `requireAnyPermission` and `requireAllPermissions`.

### 4.3 `src/services/AuthService.ts` — Remove `register()`

Remove the `register()` method. The class still needs `login`, `logout`, `resetPassword`, `getCurrentUser`, `getCurrentFirebaseUser`.

### 4.4 New API Endpoint: `api/admin/users.ts`

Vercel serverless function for Admin SDK operations:

```typescript
// POST /api/admin/users
// Body: { action: 'create', email, password, displayName, roleId }
// Body: { action: 'deactivate', uid }
// Body: { action: 'reset-password', email }
// Body: { action: 'update-role', uid, roleId }

import type { IncomingMessage, ServerResponse } from 'node:http';

export default async (req: IncomingMessage, res: ServerResponse) => {
  // 1. Verify caller's ID token
  // 2. Check caller has roleId === 'owner' in custom claims
  // 3. Execute Admin SDK operation
  // 4. Also create/update Firestore user document
  // 5. Return success/error
};
```

### 4.5 New Service: `src/services/UserManagementService.ts`

Frontend-side service to call the Admin API:

```typescript
export class UserManagementService {
  async createUser(data: {
    email: string;
    password: string;
    displayName: string;
    roleId: string;
    phone?: string;
  }): Promise<{ uid: string }> {
    const token = await auth.currentUser?.getIdToken();
    const res = await fetch('/api/admin/users', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'create', ...data }),
    });
    if (!res.ok) throw new Error((await res.json()).error);
    return res.json();
  }
  // deactivate, resetPassword, updateRole, updateStatus...
}
```

---

## 5. UI Changes

### 5.1 Remove RegisterPage

- Delete `src/modules/auth/pages/RegisterPage.tsx`
- Remove import and route from `src/app/routes/index.tsx`

### 5.2 Update LoginPage

- Remove `<Link to="/auth/register">` (create account link)
- Wire forgot-password button to call `authService.resetPassword(email)` with prompt

### 5.3 New: Settings Module

Create `src/modules/settings/` with:

```
settings/
  pages/
    ProfilePage.tsx        # User views/edits own profile
    UsersPage.tsx          # Owner user management
    ChangePasswordPage.tsx # Change own password
  components/
    UserForm.tsx           # Create/edit user dialog
    UserTable.tsx          # User list table
  hooks/
    useUsers.ts            # React Query hooks for user management
```

### 5.4 Routes

Add to router:
```tsx
const SettingsPage = lazy(() => import('../../modules/settings/pages/SettingsPage'));
const UsersPage = lazy(() => import('../../modules/settings/pages/UsersPage'));
const ProfilePage = lazy(() => import('../../modules/settings/pages/ProfilePage'));
const ChangePasswordPage = lazy(() => import('../../modules/settings/pages/ChangePasswordPage'));

// In router children:
{
  path: 'settings',
  element: <ProtectedRoute requiredPermissions={['settings:read']}><SettingsPage /></ProtectedRoute>,
  children: [
    { index: true, element: <Navigate to="/settings/profile" replace /> },
    { path: 'profile', element: <ProfilePage /> },
    { path: 'users', element: <ProtectedRoute requiredPermissions={['users:read']}><UsersPage /></ProtectedRoute> },
    { path: 'change-password', element: <ChangePasswordPage /> },
  ],
},
```

### 5.5 Sidebar Updates

Add "Settings" group to `navItems` with:
- Profile (visible to all authenticated users)
- Users (visible to users with `users:read` or `'*'` permission)

Add Profile link at bottom (next to user avatar).

### 5.6 Profile Page

- Display current user info (name, email, phone, role)
- Edit form for name, phone
- Change password link

### 5.7 Users Page

- Data table showing: name, email, role, status, last login
- Action buttons: Create, Edit, Deactivate, Reset Password
- Create form: name, email, phone, role dropdown, temporary password
- Edit dialog: change role, phone, status

---

## 6. Test Plan

### 6.1 Unit Tests (New: `src/services/__tests__/UserManagementService.test.ts`)

| Test | Description |
|------|-------------|
| `owner creates user` | Call createUser API, expect Firestore doc + Auth user created |
| `owner deactivates user` | Update isActive to false, user cannot login |
| `owner resets password` | Send password reset email via Admin SDK |
| `owner updates user role` | Change roleId => custom claim updated |
| `owner account protection` | Owner cannot delete or downgrade own account |

### 6.2 Authorization Tests (New: `src/modules/settings/__tests__/`)

| Test | Description |
|------|-------------|
| `employee cannot create users` | Non-owner call to createUser returns 403 |
| `employee cannot change roles` | Non-owner call to updateRole returns 403 |
| `employee sees own profile only` | Non-owner cannot see user list |
| `owner sees all users` | Owner can see full user list |

### 6.3 Updated `AuthorizationService.test.ts`

| Test | Description |
|------|-------------|
| `wildcard permission grants all` | Role with `['*']` passes any requirePermission check |
| `wildcard passess requireAny` | `['*']` satisfies requireAnyPermission |
| `wildcard passess requireAll` | `['*']` satisfies requireAllPermissions |

### 6.4 Registration Removal Verification

| Check | Description |
|-------|-------------|
| No `/auth/register` route | 404 when navigating to /auth/register |
| No register link on login page | Login page shows login form only |
| `AuthService.register` removed | Import fails if any file still references it |

---

## 7. Migration Steps

### Phase 1: Foundation (no UI changes, system still works)

1. Add `'*'` to `Permission` type union
2. Update `AuthorizationService` to handle `'*'` in `requirePermission`, `requireAnyPermission`, `requireAllPermissions`
3. Update `authStore.hasPermission/hasAnyPermission/hasAllPermissions` to handle `'*'`
4. Update Firestore rules `hasPerm()` to handle `'*'`
5. Deploy updated rules: `npx firebase deploy --only firestore:rules`

### Phase 2: Owner Bootstrap

6. Update `scripts/bootstrap-admin.ts` → `scripts/bootstrap-owner.ts`:
   - Creates `roles/owner` document with `["*"]` permissions
   - Assigns `roleId: "owner"` custom claim
   - Creates Firestore user document for the owner
7. Run the updated script for the first owner account

### Phase 3: Remove Public Registration

8. Delete `RegisterPage.tsx`
9. Remove register route from router
10. Remove register link from LoginPage
11. Remove `register()` method from `AuthService`
12. Verify no remaining imports/references to RegisterPage

### Phase 4: Settings Module

13. Create `src/modules/settings/` directory structure
14. Implement `ProfilePage` (view + edit name, phone)
15. Implement `ChangePasswordPage`
16. Implement `UsersPage` with user table
17. Implement `UserForm` component
18. Implement `api/admin/users.ts` serverless function
19. Implement `UserManagementService`
20. Add settings routes to router
21. Add sidebar navigation entries

### Phase 5: Forgotten Password

22. Wire the forgot-password button on LoginPage:
    - Prompt user for email
    - Call `authService.resetPassword(email)`
    - Show success message ("Check your email")

### Phase 6: Verification

23. Run full test suite: `npm test`
24. Run build: `npm run build`
25. TypeScript check: `npx tsc --noEmit`
26. Deploy updated Firestore rules
27. Push to GitHub, redeploy Vercel
28. Verify flow end-to-end:
    - Login as owner
    - Create user via settings page
    - Logout, login as new user
    - Verify new user has correct permissions
    - Verify new user can change own password
    - Verify new user cannot access user management
    - Verify owner cannot delete own account

---

## 8. Files Changed Summary

| File | Action |
|------|--------|
| `src/types/firebase/roles.ts` | Edit — add `'*'` to Permission |
| `src/services/AuthorizationService.ts` | Edit — handle `'*'` in all 3 check methods |
| `src/stores/authStore.ts` | Edit — handle `'*'` in hasPermission/hasAny/hasAll |
| `src/services/AuthService.ts` | Edit — remove `register()` |
| `src/modules/auth/pages/RegisterPage.tsx` | Delete |
| `src/modules/auth/pages/LoginPage.tsx` | Edit — wire forgot password, remove register link |
| `src/app/routes/index.tsx` | Edit — remove register route, add settings routes |
| `src/app/components/Sidebar.tsx` | Edit — add Settings nav items, add profile link |
| `firestore.rules` | Edit — wildcard support in hasPerm, owner deletion protection |
| `scripts/bootstrap-admin.ts` | Edit — rename to bootstrap-owner.ts, create owner role |
| `scripts/bootstrap-owner.ts` | Renamed from bootstrap-admin.ts |
| `src/modules/settings/pages/ProfilePage.tsx` | Create |
| `src/modules/settings/pages/UsersPage.tsx` | Create |
| `src/modules/settings/pages/ChangePasswordPage.tsx` | Create |
| `src/modules/settings/components/UserForm.tsx` | Create |
| `src/modules/settings/hooks/useUsers.ts` | Create |
| `api/admin/users.ts` | Create |
| `src/services/UserManagementService.ts` | Create |
| `src/services/__tests__/UserManagementService.test.ts` | Create |
| `src/modules/settings/__tests__/UserManagement.test.tsx` | Create |

**Total: ~20 files changed, ~10 new files created, ~2 deleted**
