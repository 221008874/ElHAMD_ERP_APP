/**
 * PHASE 1 (LOCAL ONLY) — referential-integrity pre-flight for the candidate set.
 *
 * SAFETY: imports NO Firebase SDK, makes NO network call. Reads only
 * scripts/backup-before-wipe.json and the current-snapshot summary already captured
 * in audit/.recovery-manifest.json. Restores nothing.
 *
 * Question: if the operator approves the P0/P1 candidate set, would restoring it
 * create dangling references? Checks each candidate document's foreign keys against
 * (a) the candidate set itself and (b) documents that still exist in production.
 *
 * Usage: npx vite-node audit/restore-referential-integrity.mts
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const backup = JSON.parse(readFileSync(resolve(process.cwd(), 'scripts/backup-before-wipe.json'), 'utf8'));
const currentManifest = JSON.parse(readFileSync(resolve(process.cwd(), 'audit/.recovery-manifest.json'), 'utf8'));

// The approved-candidate set from PRODUCTION-RECOVERY-MANIFEST.md section 4, in
// dependency order. Nothing outside this list would be restored.
const CANDIDATE_COLLECTIONS = [
  'accounts', 'fiscal_periods', 'categories', 'warehouses', 'locations',
  'suppliers', 'customers', 'products', 'stock_levels', 'stock_lots',
];

/** ids that would exist AFTER an approved restore = candidates + current survivors */
const survivingIds = (col: string): Set<string> => {
  const s = new Set<string>();
  for (const r of currentManifest.collections[col] ?? []) {
    if (r.currentPresence === 'PRESENT') s.add(r.id);
  }
  return s;
};
const candidateIds = (col: string): Set<string> => {
  const s = new Set<string>();
  for (const r of currentManifest.collections[col] ?? []) {
    if (r.currentPresence === 'ABSENT') s.add(r.id);
  }
  return s;
};

function decode(v: any): any {
  if (v === null || v === undefined) return null;
  if (!v || typeof v !== 'object') return v;
  if ('stringValue' in v) return v.stringValue;
  if ('booleanValue' in v) return v.booleanValue;
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return Number(v.doubleValue);
  if ('timestampValue' in v) return v.timestampValue;
  if ('nullValue' in v) return null;
  if ('arrayValue' in v) return (v.arrayValue?.values ?? []).map(decode);
  if ('mapValue' in v) {
    const o: Record<string, any> = {};
    for (const [k, val] of Object.entries(v.mapValue?.fields ?? {})) o[k] = decode(val);
    return o;
  }
  return v;
}
// decode() handles TYPED VALUES only; a document's `fields` is a plain container, so
// it must be walked per-entry. Calling decode() on the container returns it unchanged.
const decodeFields = (fields: any): Record<string, any> => {
  const o: Record<string, any> = {};
  for (const [k, v] of Object.entries(fields ?? {})) o[k] = decode(v);
  return o;
};
const docData = (col: string, id: string): any => {
  const d = (backup[col] ?? []).find((x: any) => String(x.name ?? '').split('/').pop() === id);
  return d ? decodeFields(d.fields) : null;
};

// field -> referenced collection. Discovered from the schema, verified by inspection.
const FK: Record<string, Record<string, string>> = {
  warehouses: { locationId: 'locations' },
  locations: { warehouseId: 'warehouses' },
  products: { categoryId: 'categories' },
  stock_levels: { productId: 'products', warehouseId: 'warehouses', locationId: 'locations' },
  stock_lots: { productId: 'products', warehouseId: 'warehouses' },
  supplier_invoices: { supplierId: 'suppliers' },
  stock_movements: { productId: 'products' },
  purchase_orders: { supplierId: 'suppliers', warehouseId: 'warehouses' },
  goods_receipts: { supplierId: 'suppliers', purchaseOrderId: 'purchase_orders' },
  customer_invoices: { customerId: 'customers' },
  sales_orders: { customerId: 'customers' },
  deliveries: { salesOrderId: 'sales_orders' },
  purchase_requisitions: { requestedBy: 'users' },
};

interface Finding { collection: string; id: string; field: string; value: string; target: string; problem: string }
const dangling: Finding[] = [];
const resolvable: { collection: string; field: string; count: number }[] = [];
const unknownTargets = new Set<string>();

for (const col of CANDIDATE_COLLECTIONS) {
  const map = FK[col];
  if (!map) continue;
  for (const id of candidateIds(col)) {
    const data = docData(col, id);
    if (!data) continue;
    for (const [field, target] of Object.entries(map)) {
      const val = data[field];
      if (val === undefined || val === null || val === '') continue;
      if (target === 'users') { unknownTargets.add('users'); continue; }   // not in backup
      const ok = candidateIds(target).has(val) || survivingIds(target).has(val);
      const row = resolvable.find((r) => r.collection === col && r.field === field);
      if (row) row.count++; else resolvable.push({ collection: col, field, count: 1 });
      if (!ok) {
        dangling.push({
          collection: col, id, field, value: String(val), target,
          problem: candidateIds(target).has(val) ? 'unexpected' : 'target neither restorable nor present',
        });
      }
    }
  }
}

const report = {
  generatedAt: new Date().toISOString(),
  network: 'none — no Firebase SDK imported, no request issued',
  candidateCollections: CANDIDATE_COLLECTIONS,
  candidateDocumentCount: CANDIDATE_COLLECTIONS.reduce((n, c) => n + candidateIds(c).size, 0),
  foreignKeysChecked: resolvable,
  unknownTargetCollections: [...unknownTargets],
  danglingReferenceCount: dangling.length,
  danglingReferences: dangling,
  verdict: dangling.length === 0
    ? 'SAFE — every foreign key in the candidate set resolves to a restorable or surviving document'
    : 'BLOCKED — restoring the candidate set as-is would create dangling references',
};
writeFileSync(resolve(process.cwd(), 'audit/.restore-referential-integrity.json'), JSON.stringify(report, null, 2));

console.log('RESTORE REFERENTIAL-INTEGRITY PRE-FLIGHT (local only, no network)');
console.log('  candidate documents            :', report.candidateDocumentCount);
console.log('  foreign keys checked           :', resolvable.length);
console.log('  unknown target collections     :', [...unknownTargets].join(', ') || 'none');
console.log('  dangling references            :', dangling.length);
for (const d of dangling.slice(0, 25)) {
  console.log(`    ${d.collection}/${d.id}.${d.field} = ${d.value} -> ${d.target} (${d.problem})`);
}
if (dangling.length > 25) console.log(`    ... and ${dangling.length - 25} more`);
console.log('  verdict:', report.verdict);
