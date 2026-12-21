/**
 * Generates scratch ruleset variants for the F4-01 Req2/3 EVAL_ERROR diagnosis.
 * Production firestore.rules is READ ONLY and never modified.
 *
 * Every variant differs from the production baseline by exactly ONE diagnostic
 * condition, all inside the `inventory_reservations` `allow update` rule.
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';

const baseRaw = readFileSync(resolve(process.cwd(), 'firestore.rules'), 'utf8');
// Normalise CRLF so the literal template below matches regardless of EOL.
const base = baseRaw.replace(/\r\n/g, '\n');
const dir = resolve(process.cwd(), 'audit/.scratch-rules');
mkdirSync(dir, { recursive: true });

const UPDATE_BLOCK = `      allow update: if hasAnyPerm(['sales:write', 'inventory:write'])
        && validInventoryUpdateMetadata()
        && validInventoryReservationUpdateFields()
        && validInventoryReservationSchema()
        && immutableFields([
          'id', 'salesOrderId', 'salesOrderNumber', 'productId', 'warehouseId',
          'stockLevelId', 'originalQuantity', 'createdAt', 'createdBy', 'deletedAt'
        ])
        && request.resource.data.id == reservationId;`;

if (!base.includes(UPDATE_BLOCK)) {
  console.error('BASELINE BLOCK NOT FOUND — aborting; production file shape changed.');
  process.exit(1);
}

const variants = {
  // V0: production rules, byte-for-byte
  v0_baseline: (s) => s,
  // V5 (decisive): remove the update rule entirely. If EVAL_ERROR persists,
  // the update rule is NOT the cause.
  v5_no_update_rule: (s) => s.replace(UPDATE_BLOCK, '      allow update: if false;'),
  // V1: drop only immutableFields(...)
  v1_no_immutableFields: (s) => s.replace(
    UPDATE_BLOCK,
    `      allow update: if hasAnyPerm(['sales:write', 'inventory:write'])
        && validInventoryUpdateMetadata()
        && validInventoryReservationUpdateFields()
        && validInventoryReservationSchema()
        && request.resource.data.id == reservationId;`,
  ),
  // V2: drop only validInventoryReservationUpdateFields()
  v2_no_resUpdateFields: (s) => s.replace(
    UPDATE_BLOCK,
    `      allow update: if hasAnyPerm(['sales:write', 'inventory:write'])
        && validInventoryUpdateMetadata()
        && validInventoryReservationSchema()
        && immutableFields([
          'id', 'salesOrderId', 'salesOrderNumber', 'productId', 'warehouseId',
          'stockLevelId', 'originalQuantity', 'createdAt', 'createdBy', 'deletedAt'
        ])
        && request.resource.data.id == reservationId;`,
  ),
  // V3: drop only validInventoryUpdateMetadata()
  v3_no_updateMetadata: (s) => s.replace(
    UPDATE_BLOCK,
    `      allow update: if hasAnyPerm(['sales:write', 'inventory:write'])
        && validInventoryReservationUpdateFields()
        && validInventoryReservationSchema()
        && immutableFields([
          'id', 'salesOrderId', 'salesOrderNumber', 'productId', 'warehouseId',
          'stockLevelId', 'originalQuantity', 'createdAt', 'createdBy', 'deletedAt'
        ])
        && request.resource.data.id == reservationId;`,
  ),
  // V6: keep only hasAnyPerm — isolates whether ANY helper is implicated
  v6_perm_only: (s) => s.replace(
    UPDATE_BLOCK,
    `      allow update: if hasAnyPerm(['sales:write', 'inventory:write']);`,
  ),
};

for (const [name, fn] of Object.entries(variants)) {
  const out = fn(base);
  if (name !== 'v0_baseline' && out === base) {
    console.error(`VARIANT ${name} DID NOT CHANGE THE FILE — aborting`);
    process.exit(1);
  }
  writeFileSync(resolve(dir, `${name}.rules`), out, 'utf8');
}
console.log(`wrote ${Object.keys(variants).length} scratch rulesets to audit/.scratch-rules/`);
console.log(`baseline update block occurrences: ${base.split(UPDATE_BLOCK).length - 1}`);
