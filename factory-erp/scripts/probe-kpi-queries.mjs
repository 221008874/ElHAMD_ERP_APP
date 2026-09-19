// Read-only probe: runs the exact queries getFactoryKpis() fires, in the same
// order, and reports which one fails and why. Uses the server SDK + service
// account (bypasses security rules) so failures here are indexes, not
// permissions. Writes nothing.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import admin from 'firebase-admin';

const __dirname = dirname(fileURLToPath(import.meta.url));
const serviceAccount = JSON.parse(
  readFileSync(join(__dirname, 'service-account.json'), 'utf8'),
);

admin.initializeApp({
  credential: admin.credential.cert(serviceAccount),
});
const db = admin.firestore();
const TS = admin.firestore.Timestamp;
const server = serviceAccount.project_id;
const live = process.env.FIREBASE_PROJECT_ID;

function q(name, coll, ...constraints) {
  return { name, coll, q: db.collection(coll).where(...constraints) };
}
function qIn(name, coll, field, values) {
  return { name, coll, q: db.collection(coll).where(field, 'in', values) };
}
function qRange(name, coll, field, op, value) {
  return { name, coll, q: db.collection(coll).where(field, op, value) };
}
function qOrd(name, coll, field, dir) {
  return { name, coll, q: db.collection(coll).orderBy(field, dir).limit(1) };
}

// Same day-boundary math as ProductionService.getDashboardSummary
const today = new Date();
today.setHours(0, 0, 0, 0);

const qualityStatuses = ['open', 'investigating', 'containment', 'corrective_action'];
const capaStatuses = ['open', 'investigating', 'action_planned', 'implementing'];

const probes = [
  // ── inventory ──────────────────────────────────────────────
  { name: 'inventory.stock_levels.getAll', q: db.collection('stock_levels') },
  // ── procurement ────────────────────────────────────────────
  qIn('procurement.pr.status-in', 'purchase_requisitions', 'status', ['draft', 'submitted']),
  q('procurement.pr.submitted', 'purchase_requisitions', 'status', '==', 'submitted'),
  qIn('procurement.po.status-in', 'purchase_orders', 'status', ['approved', 'sent']),
  q('procurement.po.sent', 'purchase_orders', 'status', '==', 'sent'),
  // ── production ─────────────────────────────────────────────
  q('production.boms.active', 'boms', 'status', '==', 'active'),
  q('production.po.pending', 'production_orders', 'status', '==', 'pending'),
  q('production.po.processing', 'production_orders', 'status', '==', 'processing'),
  q('production.po.completed+endDate>=', 'production_orders', 'status', '==', 'completed'),
  qRange('production.po.endDate>=', 'production_orders', 'endDate', '>=', TS.fromDate(today)),
  // ── quality ────────────────────────────────────────────────
  qIn('quality.ncrs.status-in', 'ncrs', 'status', qualityStatuses),
  qIn('quality.capas.status-in', 'capas', 'status', capaStatuses),
  { name: 'quality.capas.overdue', coll: 'capas', q: db.collection('capas').where('status', 'in', capaStatuses).where('targetDate', '<', TS.now()) },
  q('quality.insp.scheduled', 'quality_inspections', 'status', '==', 'scheduled'),
  q('quality.insp.in_progress', 'quality_inspections', 'status', '==', 'in_progress'),
  { name: 'quality.ncrs.critical+!=closed', coll: 'ncrs', q: db.collection('ncrs').where('severity', '==', 'critical').where('status', '!=', 'closed') },
  { name: 'quality.insp.completed+orderBy(performedDate desc)', coll: 'quality_inspections', q: db.collection('quality_inspections').where('status', '==', 'completed').orderBy('performedDate', 'desc').limit(100) },
  { name: 'quality.ncrs.trend(reportedDate>=)', coll: 'ncrs', q: db.collection('ncrs').where('reportedDate', '>=', TS.fromDate(new Date(Date.now() - 180 * 864e5))).limit(1000) },
  // ── maintenance ────────────────────────────────────────────
  qIn('maint.wo.open', 'maintenance_work_orders', 'status', ['scheduled', 'in_progress']),
  { name: 'maint.wo.overdue', coll: 'maintenance_work_orders', q: db.collection('maintenance_work_orders').where('status', '==', 'scheduled').where('scheduledDate', '<', TS.now()) },
  q('maint.wo.completed', 'maintenance_work_orders', 'status', '==', 'completed'),
  // ── mrp ────────────────────────────────────────────────────
  qOrd('mrp.lastRun(orderBy createdAt desc)', 'mrp_runs', 'createdAt', 'desc'),
  { name: 'mrp.pending(orderBy requiredByDate asc)', coll: 'mrp_planned_orders', q: db.collection('mrp_planned_orders').where('status', '==', 'pending').orderBy('requiredByDate', 'asc') },
  // aggregate counts (getCountFromServer path)
  { name: 'agg.count: production_orders status==pending', coll: 'production_orders', q: db.collection('production_orders').where('status', '==', 'pending'), count: true },
  { name: 'agg.count: production_orders status+endDate', coll: 'production_orders', q: db.collection('production_orders').where('status', '==', 'completed').where('endDate', '>=', TS.fromDate(today)), count: true },
  { name: 'agg.count: purchase_requisitions status-in', coll: 'purchase_requisitions', q: db.collection('purchase_requisitions').where('status', 'in', ['draft', 'submitted']), count: true },
];

let failures = 0;
for (const p of probes) {
  try {
    if (p.count) {
      await p.q.count().get();
    } else {
      await p.q.limit(1).get();
    }
    console.log(`  OK    ${p.name}`);
  } catch (err) {
    failures += 1;
    console.log(`  FAIL  ${p.name}`);
    console.log(`         code: ${err.code ?? '(none)'}`);
    const idx = String(err.message || '').match(/https:\/\/console\.firebase\.google\.com[^\s"']*/);
    if (idx) console.log(`         index: ${idx[0]}`);
    else console.log(`         msg: ${String(err.message).slice(0, 220)}`);
  }
}

console.log(`\nproject: ${server}${live && live !== server ? ` (env: ${live})` : ''} — ${failures} failing probe(s)`);
process.exit(0);
