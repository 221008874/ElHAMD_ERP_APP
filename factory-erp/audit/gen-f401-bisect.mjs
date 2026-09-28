/**
 * Scratch-only bisect of the inventory_reservations CREATE condition.
 * Production firestore.rules is READ ONLY. Every variant differs from the
 * baseline by exactly ONE change: the CREATE condition of that single rule.
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';

const base = readFileSync(resolve(process.cwd(), 'firestore.rules'), 'utf8').replace(/\r\n/g, '\n');
const dir = resolve(process.cwd(), 'audit/.scratch-bisect');
mkdirSync(dir, { recursive: true });

const A = `hasAnyPerm(['sales:write', 'sales:approve', 'inventory:write'])`;
const B = `validInventoryCreateMetadata()`;
const C = `validInventoryReservationSchema()`;
const D = `request.resource.data.id == reservationId`;

const OLD = `      allow create: if ${A}
        && ${B}
        && ${C}
        && ${D};`;

if (!base.includes(OLD)) { console.error('CREATE BLOCK NOT FOUND — aborting'); process.exit(1); }

const conds = {
  v0_false: 'false',
  v1_A: A,
  v2_B: B,
  v3_C: C,
  v4_D: D,
  v5_AB: `${A} && ${B}`,
  v6_ABC: `${A} && ${B} && ${C}`,
  v7_ABCD: `${A} && ${B} && ${C} && ${D}`,
  v8_AC: `${A} && ${C}`,
  v9_AD: `${A} && ${D}`,
  v10_BC: `${B} && ${C}`,
  v11_BD: `${B} && ${D}`,
  v12_CD: `${C} && ${D}`,
  // nested probes inside hasAnyPerm
  v13_permOnly_eq: `roleId() == 'owner' || rolePermissions().hasAny(['sales:write', 'sales:approve', 'inventory:write'])`,
  v14_rolePermsOnly: `rolePermissions().hasAny(['sales:write', 'sales:approve', 'inventory:write'])`,
  v15_isAuthOnly: `isAuth()`,
  v16_ownerEqOnly: `roleId() == 'owner'`,
  v17_rolePerms_noHasAny: `rolePermissions().size() >= 0`,
  v18_isRoleUsable: `isRoleUsable(roleDoc())`,
  v19_roleDocNullSafe: `roleDoc() == null`,
  v20_permsHasAll: `rolePermissions().hasAll(['sales:write'])`,
};

for (const [name, cond] of Object.entries(conds)) {
  const out = base.replace(OLD, `      allow create: if ${cond};`);
  if (out === base) { console.error(`${name}: NO CHANGE — aborting`); process.exit(1); }
  writeFileSync(resolve(dir, `${name}.rules`), out.replace(/\n/g, '\r\n'), 'utf8');
}
console.log(`wrote ${Object.keys(conds).length} scratch variants to audit/.scratch-bisect/`);
