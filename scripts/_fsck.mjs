import { execFileSync } from 'node:child_process';

const cwd = 'C:/Users/boda.DESKTOP-019V550/factory-erp';
const fsOut = execFileSync('git', ['fsck', '--no-reflogs'], { cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
const commits = [...fsOut.matchAll(/dangling commit ([0-9a-f]{40})/g)].map((m) => m[1]);
console.log('dangling commits', commits.length);
const rows = [];
for (const c of commits) {
  try {
    const out = execFileSync('git', ['show', `${c}:factory-erp/scripts/real-ui-ops.mjs`], { cwd, maxBuffer: 64 * 1024 * 1024 });
    rows.push([c, out.length, out.includes(Buffer.from('saveBlocked', 'utf8')), out.includes(Buffer.from('uxEnsureRunScaffold', 'utf8')), out.includes(Buffer.from('fsDenied', 'utf8'))]);
  } catch { /* no such path */ }
}
rows.sort((a, b) => b[1] - a[1]);
for (const r of rows.slice(0, 12)) console.log(r.join('  '));
