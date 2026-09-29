# ACCOUNT DEPENDENCY CLOSURE RESTORE — 2026-09-29

**Project:** `elhamd-erp-b755a`  
**Generated:** 2026-09-29T03:30:53.123Z  
**Decision:** PROCEED

## PHASE 2 GATES

| Gate | Result |
|---|---|
| `G1_safetyBackup` | **PASS** |
| `G2_allAbsent` | **PASS** |
| `G3_noForeignPath` | **PASS** |
| `G4_hashesMatch` | **PASS** |
| `G5_parentsResolve` | **PASS** |
| `G6_noCodeCollision` | **PASS** |
| `G7_typeFidelity` | **PASS** |
| `G8_writeSetIsTen` | **PASS** |

## PHASE 3 — WRITE

- Batch: single atomic WriteBatch
- Operations: create 10, set 0, update 0, merge 0, upsert 0, delete 0

| Code | Document ID | Fields | Payload SHA-256 |
|---|---|---|---|
| `1000` | `kiRqcLHJBbdb2y1Y61Rm` | 18 | `d7029440623611310afb…` |
| `1100` | `j4FHgRyxMKdYMgyPGKhC` | 18 | `079897ba5dad2b653aa4…` |
| `1110` | `YUOvA3l80OYR1ArEGStH` | 18 | `5396d56893e857a224a4…` |
| `1120` | `rqpvvWgJ1Yomx9FefAMq` | 18 | `b8e40d00ddeb11a07f8a…` |
| `1141` | `nBMrm9Uxq9dBgIghg6uq` | 18 | `9e1dccc8d0dc020f1aaf…` |
| `1150` | `aVQjFgk5DdgVFid0n331` | 18 | `63759fb6c93e1bcac978…` |
| `3200` | `hesd3YwJ2wtBmpo4d1ej` | 18 | `1c8538e5ab92864a61e9…` |
| `4100` | `ktKAnOYOuoEzxIkVXRZP` | 18 | `5e61fcba3196bcc1fe0e…` |
| `5100` | `bseoSi9aAwSX1rCcnuf1` | 18 | `c872c8789d9ba8e1168c…` |
| `2130` | `wABKimc8m5M2RMO9XWua` | 18 | `8ee4bc9db26ff59349fb…` |

## POST-WRITE VERIFICATION

| Code | Exists | Deep-equal | Types preserved |
|---|---|---|---|
| `1000` | true | **true** | true |
| `1100` | true | **true** | true |
| `1110` | true | **true** | true |
| `1120` | true | **true** | true |
| `1141` | true | **true** | true |
| `1150` | true | **true** | true |
| `3200` | true | **true** | true |
| `4100` | true | **true** | true |
| `5100` | true | **true** | true |
| `2130` | true | **true** | true |

- All 10 verified: **true**
- Accounts 30 → 40 (expected 40): **true**
- Pre-existing accounts unchanged: **true**
- `accounting_settings/default` unchanged: **true**
- Dangling `parentId` in chart: 5 (was 8 pre-restore); among restored: 0

### Accounts that previously dangled on 1100

| Code | parentId | Now resolves |
|---|---|---|
| `1130` | `j4FHgRyxMKdYMgyPGKhC` | **true** |
| `1140` | `j4FHgRyxMKdYMgyPGKhC` | **true** |
| `1160` | `j4FHgRyxMKdYMgyPGKhC` | **true** |

## OPERATION COUNTERS

| Operation | Count |
|---|---|
| Production **creates** | **10** |
| Production sets | 0 |
| Production updates | 0 |
| Production deletes | 0 |
| Production merges/upserts | 0 |
| Firestore reads | 14 |
| Local report files written | 1 |

## SAFETY BACKUP

`audit/.pre-restore-closure-backup-2026-09-29T03-30-46-213Z.json` — accounts `4d65ffbfdceef5fa3a1d3f983a6809e8ec47623b53906101ae2a485a9822ce7a`, settings `4b90bc863c5dbf1485fd8d2f0ecdc5f7591a3189965aaf61d4ec84c218ee563e`.

