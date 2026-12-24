# Firestore Quota Baseline — `elhamd-erp-b755a`

**Snapshot taken:** 2026-09-27 (local machine time, Europe/Cairo, UTC+03)
**Taken by:** audit tooling, read-only. No Firebase Console, CLI, or API call was
made to obtain these values, because no authenticated read path was available.

> ## ⚠ READ THIS FIRST
> **Current Firestore USAGE is `UNAVAILABLE — NOT VERIFIED`.**
> No quota/usage figure was recovered from the Firebase Console, the Google Cloud
> console, `gcloud`, the Firebase CLI, or any local artifact. The only numbers
> below are a **plan-limit claim written in this repository's own documentation**,
> not a measurement and not console-verified.
>
> Because usage is unknown, the quota guard **refuses to authorise any
> real-Firestore test** in this state. That is the intended fail-closed behaviour,
> not a defect. See `firestore-quota-budget.json` and
> `lib/firestoreQuotaGuard.mjs`.

---

## 1. Project identity

| Field | Value | Type | Source |
|---|---|---|---|
| Firebase project ID | `elhamd-erp-b755a` | **verified** | `.firebaserc` → `projects.default` |
| Database ID / name | *(default database — no explicit `databaseId` is configured anywhere in the repo)* | **observed, not quota-relevant** | `firebase.json` has no `databaseId`; client SDK call sites specify none |
| Project region / multi-region | `UNAVAILABLE — NOT VERIFIED` | — | not present in repo config |

## 2. Billing / plan state

| Field | Value |
|---|---|
| Active plan (Spark vs Blaze) | **`UNAVAILABLE — NOT VERIFIED`** |
| Source of any plan claim | `docs/go-live-checklist.md:177-178` lists *both* "Spark plan: 50K reads/day, 20K writes/day" and "Blaze plan: pay per use (**recommended** for a factory)". This is a **pre-launch checklist of things to monitor**, not a statement of the current plan. The item is an unchecked checkbox (`- [ ]`), i.e. not yet actioned. |
| Conclusion | The active billing state **cannot be determined from local evidence** and is not inferred. |

## 3. Quota limits

| Metric | Value | Period | Kind | Source | Confidence |
|---|---|---|---|---|---|
| Document reads | `50000` | per day | quota **limit** | `docs/go-live-checklist.md:177` | **documented claim — NOT console-verified** |
| Document writes | `20000` | per day | quota **limit** | `docs/go-live-checklist.md:177` | **documented claim — NOT console-verified** |
| Document deletes | `UNAVAILABLE — NOT VERIFIED` | — | — | not stated in any local artifact | — |
| Storage | `UNAVAILABLE — NOT VERIFIED` | — | — | not stated in any local artifact | — |
| Network / egress | `UNAVAILABLE — NOT VERIFIED` | — | — | not stated in any local artifact | — |
| Maximum writes per second | `UNAVAILABLE — NOT VERIFIED` | — | — | not stated in any local artifact | — |

## 4. Current usage

| Metric | Value | Kind |
|---|---|---|
| Reads used (today) | `UNAVAILABLE — NOT VERIFIED` | current usage |
| Writes used (today) | `UNAVAILABLE — NOT VERIFIED` | current usage |
| Deletes used (today) | `UNAVAILABLE — NOT VERIFIED` | current usage |
| Storage used | `UNAVAILABLE — NOT VERIFIED` | current usage |
| Egress used | `UNAVAILABLE — NOT VERIFIED` | current usage |

**No usage figure of any kind was found in:** `audit/**`, `docs/**`, `dist/docs/**`,
`public/docs/**`, `.firebaserc`, `firebase.json`, `%TEMP%\opencode\**`, or the git
history (`git log -S 'reads/day'` returns only the two original feature commits,
i.e. the doc line, not a measurement).

## 5. Remaining quota

| Metric | Value |
|---|---|
| Reads remaining | `UNAVAILABLE — NOT VERIFIED` (requires current usage) |
| Writes remaining | `UNAVAILABLE — NOT VERIFIED` (requires current usage) |

## 6. What must happen before any real-Firestore run is permitted

1. Read the live quota + usage from the **Firebase Console → Firestore → Usage**
   page (or `gcloud firestore` / Cloud Monitoring), for project `elhamd-erp-b755a`.
2. Replace every `UNAVAILABLE — NOT VERIFIED` in this file with the observed value,
   and in `firestore-quota-budget.json` with a real number.
3. Record the source (Console screenshot path / API call) and the timestamp.
4. Re-run the guard; it will then compute reserve and headroom and either allow or
   deny the run on real numbers.

Until then the guard denies, by design.
