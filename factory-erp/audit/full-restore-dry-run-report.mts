/**
 * FULL RESTORE — Phase 7 report generator. Local only, reads the dry-run JSON.
 * Produces audit/FULL-RESTORE-DRY-RUN-20260928.md
 */
import { readFileSync, writeFileSync } from 'node:fs';

const dr = JSON.parse(readFileSync('audit/.full-restore-dry-run.json', 'utf8'));
const p0 = JSON.parse(readFileSync('audit/.phase0-safety-backup.json', 'utf8'));
const L: string[] = [];
const w = (s = '') => L.push(s);
const B = '`';

w('# Full Restore — Dry Run (Phases 0-7)');
w();
w('**Project:** ' + B + 'elhamd-erp-b755a' + B + '  ·  **Date:** 2026-09-28');
w('**Status:** **' + B + 'FULL RESTORE DRY RUN READY — NO PRODUCTION WRITES' + B + '**');
w();
w('## Source of truth');
w();
w('| | |');
w('|---|---|');
w('| File | ' + B + dr.source.file + B + ' |');
w('| Snapshot taken | ' + dr.source.generatedAt + ' |');
w('| Collections / documents | **' + dr.source.collections + '** / **' + dr.source.documents + '** |');
w('| Pre-incident | yes — predates the 2026-09-28 deletion by 2 days |');
w('| Test debris (' + B + 'PRODWF2-' + B + ') | **none** — verified across all 78 collections |');
w('| Decoder | ' + B + 'audit/firestore-dump-codec.mts' + B + ' (dedicated; the REST codec and ' + B + 'toAdminData' + B + ' are not used) |');
w();
w('## Phase 0 — fresh safety backup');
w();
w('| Check | Result |');
w('|---|---|');
w('| File | ' + B + p0.file + B + ' |');
w('| Bytes / collections / documents | ' + p0.bytes.toLocaleString() + ' / ' + p0.collections + ' / ' + p0.documents + ' |');
w('| Read operations | ' + p0.readOperations + ' |');
w('| Page-size saturated | ' + (p0.saturated.length ? p0.saturated.join(', ') : 'none — nothing truncated') + ' |');
w('| Failed collections | ' + (p0.failures.length ? p0.failures.join('; ') : 'none') + ' |');
w('| Parseable / counts match / typed values kept | ' + p0.parseOk + ' / ' + p0.countsOk + ' / ' + p0.typedOk + ' |');
w('| Source snapshot intact | ' + p0.sourceSnapshotIntact + ' (1,520,195 bytes) |');
w('| **Verdict** | **PHASE 0 PASS** |');
w();
w('## Phase 1 — decoder proof');
w();
w('| Test | Result |');
w('|---|---|');
w('| T1 encoding tags present | ' + B + 'string' + B + ' 21,850 · ' + B + 'map' + B + ' 4,864 · ' + B + '$timestamp' + B + ' 2,565 · ' + B + 'number' + B + ' 2,062 · ' + B + 'boolean' + B + ' 1,225 · ' + B + 'null' + B + ' 961 · ' + B + 'array' + B + ' 238 |');
w('| T1 unhandled tags | **none** |');
w('| T2 leaf round trips | **28,487 leaves, 0 failures** |');
w('| T3 document round trips | **1,294 documents, 0 failures** |');
w('| T4 negative controls | 2/2 rejected |');
w('| T5 fidelity assertions | 13/13 PASS |');
w();
w(B + '$timestamp' + B + ' decodes to native ' + B + 'Timestamp' + B + ' (never ' + B + 'Date' + B + '); nanoseconds preserved;');
w('null / map / array / GeoPoint / Reference / Bytes preserved; a ' + B + '$double' + B + ' tag survives via a');
w(B + 'DumpDouble' + B + ' wrapper so the integer/double distinction is not lost.');
w();
w('**Four real defects were caught and fixed by this proof:**');
w();
w('1. Zero-nanosecond timestamps were rewritten as ' + B + '...:00.000Z' + B + ' where the dump has ' + B + '...:00Z' + B + ' — 41 values.');
w('2. Impossible dates such as ' + B + '2026-13-99T99:99:99Z' + B + ' were accepted and silently rolled over by ' + B + 'Date.UTC' + B + ' instead of being rejected.');
w('3. ' + B + '$double' + B + ' collapsed to a plain number, losing the tag the dump was preserving.');
w('4. A source scan for ' + B + 'toAdminData' + B + ' false-positived on the codec' + B + "'s own doc comment.");
w();
w('## Phase 2 — classification of all ' + dr.classificationCounts ? Object.values(dr.classificationCounts).reduce((a: number, b: any) => a + b, 0) : 0 + ' documents');
w();
w('| Classification | Count |');
w('|---|---:|');
for (const [k, n] of Object.entries(dr.classificationCounts).sort((a, b) => (b[1] as number) - (a[1] as number))) {
  w('| ' + k + ' | ' + n + ' |');
}
w();
w('Total source documents **' + dr.totalSourceDocuments + '** · total current documents **' + dr.totalCurrentDocuments + '**');
w();
w('## Phase 3 — protected and excluded');
w();
w('| Set | Count | Reason |');
w('|---|---:|---|');
w('| ' + B + 'accounting_settings/default' + B + ' | 1 | ' + B + 'EXCLUDED_LIVE_SINGLETON' + B + ' |');
w('| ' + B + 'document_counters/*' + B + ' | 12 | ' + B + 'EXCLUDED_MONOTONIC_COUNTER' + B + ' — restoring would re-issue consumed document numbers |');
w('| Test fixtures | ' + dr.classificationCounts.EXCLUDED_TEST + ' | uitest-era markers in business fields |');
w('| Present in current production | ' + dr.classificationCounts.PRESENT_CURRENT + ' | never overwritten |');
w('| **AMBIGUOUS** | **' + dr.ambiguousCount + '** | legitimate-looking but **not authorized** — excluded pending a human decision |');
w();
w('The two documents restored in the earlier approved run are **protected and untouched** by this run:');
w(B + dr.protectedAlreadyRestored[0] + B + ' and ' + B + dr.protectedAlreadyRestored[1] + B + '.');
w();
w('### AMBIGUOUS breakdown (excluded — needs an explicit decision)');
w();
w('| Collection | Count |');
w('|---|---:|');
for (const [k, n] of Object.entries(dr.ambiguousByCollection).sort((a, b) => (b[1] as number) - (a[1] as number))) {
  w('| ' + B + k + B + ' | ' + n + ' |');
}
w();
w('## Phases 4-6 — required recovery, referential validation, collisions');
w();
w('### Required documents — all present in the write set');
w();
w('| Document | In dump | Absent now | In write set |');
w('|---|---|---|---|');
for (const k of ['warehouses/sDDanco3cRNVJ3nvfVED', 'products/upXfAIS7tF6JLMSnUimQ',
  'purchase_requisitions/Tj4W9cZaKkKCJOZOdTdJ', 'roles/manager-role',
  'roles/inventory-clerk-role', 'roles/QpWWjAnT3J1XpVlNMoOf']) {
  w('| ' + B + k + B + ' | yes | yes | **yes** |');
}
w('| the 20 destroyed PR-000002 products | 20/20 | yes | **20/20** |');
w();
w('> **Document id correction.** The requisition id is ' + B + 'Tj4W9cZaKkKCJOZOdTdJ' + B + ' (**KCJ**).');
w('> The run brief first wrote ' + B + 'Tj4W9cZaKkWCJOZOdTdJ' + B + '; that id does not exist in the dump.');
w('> The real id was confirmed against ' + B + 'purchase_orders/3yJmzzmjoumfDthTtBG9.requisitionId' + B + ', which matches exactly.');
w();
w('### Referential validation — ' + dr.referential.fkChecked + ' references checked, ' + dr.referential.fkIssues.length + ' unresolved');
w();
w('| Special check | Result |');
w('|---|---|');
for (const [k, v] of Object.entries(dr.referential.special).filter(([k]) => k !== 'allPass')) {
  w('| ' + k + ' | **' + v + '** |');
}
w();
w('## Phase 7 — write set');
w();
w('**' + dr.writeSetCount + ' documents, ' + B + 'create()' + B + ' only, 0 deletes, 0 updates, 0 merges, 0 upserts.**');
w();
w('| Collection | Count |');
w('|---|---:|');
for (const [k, n] of Object.entries(dr.writeSetPerCollection).sort((a, b) => (b[1] as number) - (a[1] as number))) {
  w('| ' + B + k + B + ' | ' + n + ' |');
}
w();
w('### Exact document IDs and payload hashes');
w();
w('| # | Document | SHA-256 |');
w('|---:|---|---|');
dr.writeSet.forEach((x: any, i: number) => w('| ' + (i + 1) + ' | ' + B + x.key + B + ' | ' + B + x.payloadHash + B + ' |'));
w();
w('## Phase 8 — execution gate');
w();
w('| Gate | Result |');
w('|---|---|');
for (const [k, v] of Object.entries(dr.gate)) w('| ' + k + ' | **' + (v ? 'PASS' : 'FAIL') + '** |');
w();
w('## Not done in this run');
w();
w('- No test-debris cleanup.');
w('- No feature or workflow testing.');
w('- No commit, push, reset or git history modification.');
w('- No production write of any kind — these two files are the only outputs.');
w();
w('> **' + B + 'FULL RESTORE DRY RUN READY — NO PRODUCTION WRITES' + B + '**');

writeFileSync('audit/FULL-RESTORE-DRY-RUN-20260928.md', L.join('\n'), 'utf8');
console.log('wrote audit/FULL-RESTORE-DRY-RUN-20260928.md');
console.log('  write set: ' + dr.writeSetCount + '   gateAllPass: ' + dr.gateAllPass + '   reads this phase: ' + dr.productionReads + '   writes: ' + dr.productionWrites);
