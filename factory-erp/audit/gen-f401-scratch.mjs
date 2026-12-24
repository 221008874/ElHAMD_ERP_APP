/**
 * Generates audit/f401-scratch.rules — an ISOLATED ruleset used only to
 * attribute the F4-01 `Null value error`.
 *
 * Helper functions are extracted VERBATIM from the production firestore.rules
 * (byte-for-byte, by brace matching) and never retyped, simplified, reordered
 * or rewritten. Only the `match` blocks are new, and they are bisect scaffolding
 * that cumulatively enables ONE production helper's conjuncts, in production
 * order, one per path.
 *
 * firestore.rules is READ ONLY here and is never modified.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const src = readFileSync(resolve(process.cwd(), 'firestore.rules'), 'utf8');

function grab(name) {
  const start = src.indexOf(`function ${name}(`);
  if (start < 0) throw new Error(`not found: ${name}`);
  const i = src.indexOf('{', start);
  let depth = 0;
  for (let j = i; j < src.length; j++) {
    if (src[j] === '{') depth++;
    else if (src[j] === '}') { depth--; if (depth === 0) return src.slice(start, j + 1); }
  }
  throw new Error(`unbalanced: ${name}`);
}

const HELPERS = [
  'isNonEmptyString',
  'validOptionalNonEmptyString',
  'validOptionalTimestamp',
  'validInventoryCreateMetadata',
  'validInventoryReservationSchema',
].map(grab).join('\n\n');

// Conjuncts in EXACT production order. Parenthesised groups kept intact.
const META_PARTS = [
  `data.keys().hasAll(['createdAt', 'updatedAt', 'createdBy'])`,
  `data.createdAt == request.time`,
  `data.updatedAt == request.time`,
  `data.createdBy is string`,
  `data.createdBy == request.auth.uid`,
  `(!data.keys().hasAny(['deletedAt']) || data.deletedAt == null)`,
  `(!data.keys().hasAny(['updatedBy']) || data.updatedBy == request.auth.uid)`,
];

const SCHEMA_PARTS = [
  `data.keys().hasAll(['id', 'salesOrderId', 'salesOrderNumber', 'productId', 'warehouseId', 'stockLevelId', 'originalQuantity', 'reservedQuantity', 'consumedQuantity', 'releasedQuantity', 'status'])`,
  `data.id == reservationId`,
  `isNonEmptyString(data.salesOrderId)`,
  `isNonEmptyString(data.salesOrderNumber)`,
  `isNonEmptyString(data.productId)`,
  `isNonEmptyString(data.warehouseId)`,
  `isNonEmptyString(data.stockLevelId)`,
  `data.originalQuantity is number`,
  `data.originalQuantity > 0`,
  `data.reservedQuantity is number`,
  `data.reservedQuantity >= 0`,
  `data.consumedQuantity is number`,
  `data.consumedQuantity >= 0`,
  `data.releasedQuantity is number`,
  `data.releasedQuantity >= 0`,
  `data.originalQuantity == data.reservedQuantity + data.consumedQuantity + data.releasedQuantity`,
  `data.status in ['active', 'consumed', 'released']`,
  `((data.status == 'active' && data.reservedQuantity > 0) || (data.status != 'active' && data.reservedQuantity == 0))`,
  `validOptionalNonEmptyString(data, 'lastDeliveryId')`,
  `(!data.keys().hasAny(['releaseReason']) || data.releaseReason in ['cancelled', 'short_closed', 'delivered'])`,
  `validOptionalTimestamp(data, 'releasedAt')`,
  `validOptionalTimestamp(data, 'consumedAt')`,
];

// Each stage becomes its OWN function that declares `let data =
// request.resource.data;` exactly like the production helpers do, so the
// scaffolding never references an out-of-scope identifier.
const stages = (prefix, parts) =>
  parts.map((_, i) => {
    const expr = parts.slice(0, i + 1).join('\n        && ');
    return `    function stage_${prefix}${i}() {\n      let data = request.resource.data;\n      return ${expr};\n    }`;
  }).join('\n\n') + '\n\n' +
  parts.map((_, i) =>
    `    match /${prefix}${i}/{reservationId} {\n      allow create: if stage_${prefix}${i}();\n    }`).join('\n\n');

const rules = `rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {

${HELPERS}

    // validInventoryCreateMetadata() alone, conjuncts enabled cumulatively.
${stages('meta', META_PARTS)}

    // validInventoryReservationSchema() alone, conjuncts enabled cumulatively.
${stages('schema', SCHEMA_PARTS)}

    // Both helpers together == the production CREATE rule (L1093-1095).
    match /combo/{reservationId} {
      allow create: if validInventoryCreateMetadata() && validInventoryReservationSchema();
    }

    // Control: a payload-agnostic rule. Proves the scratch harness itself is
    // sound, so any NULLVALUE elsewhere is attributable to the rule body.
    match /control/{reservationId} {
      allow create: if true;
    }

    // ---- scope probes: is the fault "wildcard referenced inside a function"? ----
    // (a) wildcard referenced INLINE in the match block
    match /scope_inline/{reservationId} {
      allow create: if request.resource.data.id == reservationId;
    }
    // (b) the SAME expression inside a named function called from the match block
    function stage_scope_fn() {
      let data = request.resource.data;
      return data.id == reservationId;
    }
    match /scope_fn/{reservationId} {
      allow create: if stage_scope_fn();
    }
    // (c) function scope, but NO wildcard — isolates the wildcard itself
    function stage_scope_const() {
      let data = request.resource.data;
      return data.id == 'X';
    }
    match /scope_const/{reservationId} {
      allow create: if stage_scope_const();
    }

    // Both helpers, PLUS an adjacent update rule that dereferences resource.data,
    // mirroring the production L1096-1103 shape whose resource.data uses are live
    // when resource == null during a create.
    match /combo_update/{reservationId} {
      allow create: if validInventoryCreateMetadata() && validInventoryReservationSchema();
      allow update: if request.resource.data.diff(resource.data).affectedKeys().hasOnly(['reservedQuantity'])
        && resource.data.keys().hasAny(['createdAt']);
    }
  }
}
`;

writeFileSync(resolve(process.cwd(), 'audit/f401-scratch.rules'), rules, 'utf8');
console.log(`wrote audit/f401-scratch.rules (${rules.length} bytes)`);
