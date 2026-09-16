// sweep-report.mjs — summarize a real-ui-ops sweep run (results.jsonl).
//
// Usage:
//   node scripts/sweep-report.mjs                # default scripts/.work/results.jsonl
//   node scripts/sweep-report.mjs --file out.jsonl [--role purchasing]
//   node scripts/sweep-report.mjs --fail-only
//
// Output: per-role PASS/FAIL/WARN/SKIP/BLOCKED table, root-cause histogram,
// per-FAIL evidence (rootCause + screenshot + detail). Exit code is 0 when
// there are no FAIL rows (infra `_net` rows are reported separately and do
// not fail the run), otherwise 1 — so CI can gate on the sweep.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_FILE = path.join(__dirname, '.work', 'results.jsonl');

function parseArgs(argv) {
  const opts = { file: process.env.SWEEP_RESULTS_FILE || DEFAULT_FILE, role: '', failOnly: false };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--file') opts.file = argv[++i];
    else if (argv[i] === '--role') opts.role = argv[++i];
    else if (argv[i] === '--fail-only') opts.failOnly = true;
  }
  return opts;
}

function load(file) {
  if (!fs.existsSync(file)) {
    console.error(`sweep-report: no results file at ${file}`);
    process.exit(2);
  }
  const rows = [];
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    if (!line.trim()) continue;
    try {
      rows.push(JSON.parse(line));
    } catch {
      // malformed line — keep going
    }
  }
  return rows;
}

const GROUPED_STATUSES = new Set(['PASS', 'FAIL', 'WARN', 'SKIP', 'BLOCKED']);

function main() {
  const opts = parseArgs(process.argv.slice(2));
  const rows = load(opts.file);
  if (!rows.length) {
    console.log('sweep-report: no rows parsed');
    process.exit(0);
  }

  const infra = rows.filter((r) => r.module === '_net');
  const ops = rows.filter((r) => r.module !== '_net' && GROUPED_STATUSES.has(r.status));
  const filtered = opts.role ? ops.filter((r) => (r.role || '') === opts.role || (!r.role && opts.role === 'global')) : ops;

  if (!opts.failOnly) {
    const roles = [...new Set(filtered.map((r) => r.role || 'global'))];
    for (const role of roles) {
      const rs = filtered.filter((r) => (r.role || 'global') === role);
      const counts = {};
      for (const r of rs) counts[r.status] = (counts[r.status] || 0) + 1;
      const order = ['PASS', 'SKIP', 'BLOCKED', 'WARN', 'FAIL'];
      const tail = order.map((k) => `${k}=${counts[k] || 0}`).join(' ');
      console.log(`## role: ${role}  (${tail})`);
      for (const r of rs) {
        const detail = (r.detail || '').replace(/\s+/g, ' ').slice(0, 110);
        const rc = r.rootCause ? ` [${r.rootCause}]` : '';
        console.log(`  [${r.status.padEnd(7)}] ${r.module}.${r.op}${rc} — ${detail || '(no detail)'}`);
      }
      const verdict = counts.FAIL ? 'FAILURES PRESENT'
        : counts.WARN ? 'WARNINGS PRESENT'
        : counts.BLOCKED ? 'blocked'
        : counts.SKIP ? 'SKIP'
        : 'clean';
      console.log(role.padEnd(10) + ' verdict: ' + verdict);
      console.log('');
    }

    const fails = filtered.filter((r) => r.status === 'FAIL' || r.status === 'WARN');
    if (fails.length) {
      console.log('## failures / warnings');
      for (const r of fails) {
        const rc = r.rootCause ? ` rootCause=${r.rootCause}` : '';
        const t = (r.screenshot ? ` screenshot=${path.basename(r.screenshot || '')}` : '');
        console.log(`  [${r.status}] ${r.module}.${r.op}${rc}${t}`);
        console.log(`      ${(r.detail || '').replace(/\s+/g, ' ').slice(0, 300)}`);
      }
    }

    const hist = {};
    for (const r of fails) {
      const rc = r.rootCause || 'unknown';
      hist[rc] = (hist[rc] || 0) + 1;
    }
    if (Object.keys(hist).length) {
      console.log('## root-cause histogram');
      for (const [rc, n] of Object.entries(hist).sort((a, b) => b[1] - a[1])) {
        console.log(`  ${String(n).padStart(3)}  ${rc}`);
      }
    }

    if (infra.length) {
      console.log('## infra (_net REST errors/slow calls)');
      for (const r of infra.slice(0, 20)) console.log(`  ${r.detail}`);
      if (infra.length > 20) console.log(`  ... and ${infra.length - 20} more`);
    }
  }

  const failed = filtered.filter((r) => r.status === 'FAIL').length;
  console.log(`sweep-report: ${filtered.length} ops, ${failed} FAIL`);
  process.exit(failed ? 1 : 0);
}

main();