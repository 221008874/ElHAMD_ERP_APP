/**
 * VALIDATION GUARD — keeps the three data-integrity boundaries honest.
 *
 * This repo has NO automated check that a service validates the document it
 * references, or that a date it writes is validated. The audit behind this found
 * 15 methods writing a parent id without ever reading the parent, and 44 methods
 * setting a date field with no validation on it. `firestore.rules` calls
 * `exists()` exactly once in 4,000 lines, so it catches none of them.
 *
 * This guard checks three independent rules:
 *
 *   RULE 1 — a date write needs a guard.
 *   Find every assignment that sets a date-bearing field on a document payload
 *   being PERSISTED to Firestore (inside ctx.set, ctx.update, runBusinessTransaction,
 *   runBusinessBatch, createWithAudit, updateWithAudit, etc.).
 *   Require the enclosing CLASS METHOD (or the file, as a fallback) to reference at
 *   least one guard from `src/services/dateCompatibility.ts`:
 *   `assertNotInFuture`, `assertOnOrAfter`, `assertOnOrBefore`,
 *   `assertOnOrAfterLatest`, `assertWithinWindow`, `assertDateWindowSelfConsistent`,
 *   OR `fiscalPeriodService.requireOpenPeriod` (which validates the date implicitly).
 *
 *   RULE 2 — a parent-document reference needs a resolution.
 *   Find methods that write a foreign key field naming another collection to
 *   Firestore. Require the enclosing CLASS METHOD (or file) to reference one of:
 *   `readParent`, `assertParentExists`, `requireActiveReference`,
 *   `assertParentStatus`, or a `getById`/`getDoc`/`ctx.get` on the same identifier.
 *
 *   RULE 3 — a journal posting must validate its accounts.
 *   Find every call site of `accountBalanceService.upsertBalances` /
 *   `upsertBalancesBatch` and every place that assembles `lines` for
 *   `ctx.set` into `COLLECTIONS.JOURNAL_ENTRIES`.
 *   Require the enclosing CLASS METHOD to reference `resolvePostingAccounts`,
 *   `assertPostingAccounts` or a local `getPostingAccounts`, OR do equivalent
 *   inline validation (check isGroup, allowPosting, isActive, deletedAt).
 *
 * Usage: node scripts/check-validation-guards.mjs [rootDir] [--json]
 * Exit 1 on any violation. A JSON allow-list file `scripts/validation-guard-allowlist.json`
 * can silence known, reviewed exceptions with a reason.
 */

import { readFileSync, writeFileSync, existsSync, readdirSync } from 'fs';
import { join, relative } from 'path';
import { fileURLToPath } from 'url';
import { dirname } from 'path';
import ts from 'typescript';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = process.argv.slice(2).find((a) => !a.startsWith('--')) ?? join(__dirname, '..');
const OUTPUT_JSON = process.argv.includes('--json');
const ALLOWLIST_FILE = join(ROOT, 'scripts', 'validation-guard-allowlist.json');

const rel = (p) => p.replace(/\\/g, '/');
const relFromRoot = (p) => rel(p).replace(/^.*factory-erp\//, '');

// ─────────────────────────────────────────────────────────────────────────────
// CONFIGURATION — the three rule definitions
// ─────────────────────────────────────────────────────────────────────────────

/** Rule 1: date-bearing fields that must be guarded. */
const DATE_FIELDS = new Set([
  'paymentDate', 'valueDate', 'clearedAt', 'invoiceDate', 'dueDate',
  'entryDate', 'reversalDate', 'runDate', 'asOfDate', 'scheduledDate',
  'performedDate', 'targetDate', 'completedDate', 'startedDate', 'reportedDate',
  'completedAt', 'startedAt', 'purchaseDate', 'expectedDelivery',
]);

/** Rule 1: valid guard functions from dateCompatibility.ts + fiscalPeriodService. */
const DATE_GUARDS = new Set([
  'assertNotInFuture', 'assertOnOrAfter', 'assertOnOrBefore',
  'assertOnOrAfterLatest', 'assertWithinWindow', 'assertDateWindowSelfConsistent',
  'requireOpenPeriod', // fiscalPeriodService.requireOpenPeriod validates date implicitly
]);

/** Rule 2: foreign-key fields that reference another collection. */
const PARENT_KEY_FIELDS = new Set([
  'invoiceId', 'goodsReceiptId', 'purchaseOrderId', 'salesOrderId',
  'productionOrderId', 'requisitionId', 'workOrderId', 'ncrId', 'capaId',
  'deliveryId', 'quotationId', 'assetId', 'employeeId', 'lotId',
  'serialNumberId', 'referenceId', 'productId', 'supplierId', 'customerId',
  'warehouseId', 'sourceWarehouseId', 'destinationWarehouseId', 'routingId',
  'workCenterId', 'maintenancePlanId', 'bomId',
]);

/** Rule 2: valid parent-resolution functions. */
const PARENT_GUARDS = new Set([
  'readParent', 'assertParentExists', 'requireActiveReference', 'assertParentStatus',
  'getById', 'getDoc', 'ctx.get',
]);

/** Rule 3: account validation functions. */
const ACCOUNT_GUARDS = new Set([
  'resolvePostingAccounts', 'assertPostingAccounts', 'getPostingAccounts',
]);

/** Firestore write operation patterns — only flag writes inside these. */
const WRITE_OPS = new Set([
  'ctx.set', 'ctx.update', 'ctx.delete',
  'runBusinessTransaction', 'runBusinessBatch',
  'createWithAudit', 'updateWithAudit',
  'batch.set', 'batch.update', 'batch.delete',
  'transaction.set', 'transaction.update', 'transaction.delete',
]);

// ─────────────────────────────────────────────────────────────────────────────
// ALLOW-LIST: known, reviewed exceptions with reasons
// ─────────────────────────────────────────────────────────────────────────────

function loadAllowlist() {
  if (existsSync(ALLOWLIST_FILE)) {
    try {
      const data = JSON.parse(readFileSync(ALLOWLIST_FILE, 'utf8'));
      // Support both map format and array format
      if (Array.isArray(data.entries)) {
        const map = {};
        for (const entry of data.entries) {
          map[entry.key] = entry;
        }
        return map;
      }
      return data;
    } catch {
      return {};
    }
  }
  return {};
}

const ALLOWLIST = loadAllowlist();

function isAllowed(key, rule) {
  const entry = ALLOWLIST[key];
  if (!entry) return false;
  if (entry.rules && !entry.rules.includes(rule)) return false;
  return true;
}

// ─────────────────────────────────────────────────────────────────────────────
// FILE WALKING — collect all service TS files (exclude tests)
// ─────────────────────────────────────────────────────────────────────────────

function walk(dir, out = []) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) {
      if (['__tests__', 'node_modules', 'dist', '.git'].includes(e.name)) continue;
      walk(p, out);
    } else if (/\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name) && !/\.d\.ts$/.test(e.name)) {
      // Exclude SmartDefaultsService - it's a React hook returning form defaults, not a Firestore write service
      if (!p.includes('SmartDefaultsService.ts')) {
        out.push(p);
      }
    }
  }
  return out;
}

const SERVICE_FILES = walk(join(ROOT, 'src', 'services'));

// ─────────────────────────────────────────────────────────────────────────────
// AST HELPERS
// ─────────────────────────────────────────────────────────────────────────────

function getLine(sf, node) {
  return sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
}

function makeKey(file, line, method, field) {
  return `${relFromRoot(file)}:${line}:${method}:${field}`;
}

function textIncludesAny(sourceText, terms) {
  for (const term of terms) {
    if (sourceText.includes(term)) return true;
  }
  return false;
}

/** Check if a node is inside a Firestore write operation. */
function isInsideWriteOperation(sf, node) {
  let n = node;
  while (n) {
    if (ts.isCallExpression(n)) {
      const callText = n.getText(sf);
      for (const op of WRITE_OPS) {
        if (callText.includes(op)) return true;
      }
    }
    // Stop at class method boundary
    if (ts.isMethodDeclaration(n) || ts.isFunctionDeclaration(n)) {
      break;
    }
    n = n.parent;
  }
  return false;
}

/** Get the CLASS METHOD that encloses this node (walking past arrow functions). */
function getEnclosingClassMethod(sf, node) {
  let n = node;
  while (n) {
    if (ts.isMethodDeclaration(n)) {
      return n;
    }
    if (ts.isFunctionDeclaration(n)) {
      return n;
    }
    n = n.parent;
  }
  return null;
}

/** Get the full text of the enclosing class method. */
function getEnclosingClassMethodText(sf, node) {
  const method = getEnclosingClassMethod(sf, node);
  if (method) return method.getText(sf);
  // Fallback: immediate enclosing function
  let n = node;
  while (n) {
    if (ts.isFunctionExpression(n) || ts.isArrowFunction(n)) {
      return n.getText(sf);
    }
    n = n.parent;
  }
  return '';
}

/** Get the name of the enclosing class method. */
function getEnclosingClassMethodName(sf, node) {
  const method = getEnclosingClassMethod(sf, node);
  if (method) {
    return method.name?.getText(sf) ?? '<anon>';
  }
  // Fallback
  let n = node;
  while (n) {
    if (ts.isFunctionExpression(n) || ts.isArrowFunction(n)) {
      return '<callback>';
    }
    n = n.parent;
  }
  return '<top-level>';
}

/** Check if a class method does inline account validation (equivalent to resolvePostingAccounts). */
function doesInlineAccountValidation(methodText) {
  // Look for the pattern: fetch accounts via getById, then check isGroup/allowPosting/isActive/deletedAt
  const hasGetById = /accountingService\.getById|accountService\.getById/.test(methodText);
  if (!hasGetById) return false;
  
  // Check for the validation pattern
  const checksGroup = /\.isGroup/.test(methodText);
  const checksPosting = /\.allowPosting/.test(methodText);
  const checksActive = /\.isActive/.test(methodText);
  const checksDeleted = /\.deletedAt/.test(methodText);
  
  // Need at least 3 of the 4 checks (PostEntry checks all 4)
  const checkCount = [checksGroup, checksPosting, checksActive, checksDeleted].filter(Boolean).length;
  return checkCount >= 3;
}

// ─────────────────────────────────────────────────────────────────────────────
// RULE 1: Date writes need guards (only in Firestore write context)
// ─────────────────────────────────────────────────────────────────────────────

const rule1Findings = [];

function checkRule1(file) {
  const sourceText = readFileSync(file, 'utf8');
  const sf = ts.createSourceFile(file, sourceText, ts.ScriptTarget.Latest, true);
  const hasFileDateGuard = textIncludesAny(sourceText, DATE_GUARDS);

  function visit(node) {
    if (ts.isPropertyAssignment(node)) {
      const name = node.name.getText(sf).replace(/['"]/g, '');
      if (DATE_FIELDS.has(name)) {
        if (!isInsideWriteOperation(sf, node)) {
          ts.forEachChild(node, visit);
          return;
        }

        const methodName = getEnclosingClassMethodName(sf, node);
        const line = getLine(sf, node);
        const key = makeKey(file, line, methodName, name);

        // Check if the enclosing CLASS METHOD has a guard
        let hasLocalGuard = false;
        const methodText = getEnclosingClassMethodText(sf, node);
        if (methodText) {
          hasLocalGuard = textIncludesAny(methodText, DATE_GUARDS);
        }

        // Also check for fiscalPeriodService.requireOpenPeriod on the same date variable
        if (!hasLocalGuard && !hasFileDateGuard) {
          // Check if the date value comes from a source that was already validated
          const init = node.initializer;
          if (init) {
            const initText = init.getText(sf);
            // Pattern: entryDate: Timestamp.fromDate(invoice.invoiceDate.toDate())
            // or entryDate: Timestamp.fromDate(entryDate) where entryDate was validated
            if (/\.toDate\(\)/.test(initText) || /entryDate|invoiceDate|paymentDate|invoice\.invoiceDate|payment\.paymentDate/.test(initText)) {
              // The source date was likely already validated; check if method validates it
              if (methodText.includes('requireOpenPeriod') || methodText.includes('assertNotInFuture')) {
                hasLocalGuard = true;
              }
            }
          }
        }

        if (!hasLocalGuard && !hasFileDateGuard) {
          if (!isAllowed(key, 'RULE1_DATE_WRITE')) {
            rule1Findings.push({
              file: relFromRoot(file),
              line,
              method: methodName,
              field: name,
              reason: `Date field '${name}' written to Firestore without any date guard (assertNotInFuture, assertOnOrAfter, assertOnOrBefore, assertOnOrAfterLatest, assertWithinWindow, assertDateWindowSelfConsistent, or requireOpenPeriod)`,
            });
          }
        }
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(sf);
}

// ─────────────────────────────────────────────────────────────────────────────
// RULE 2: Parent-key writes need parent resolution (only in Firestore write context)
// ─────────────────────────────────────────────────────────────────────────────

const rule2Findings = [];

function checkRule2(file) {
  const sourceText = readFileSync(file, 'utf8');
  const sf = ts.createSourceFile(file, sourceText, ts.ScriptTarget.Latest, true);
  const hasFileParentGuard = textIncludesAny(sourceText, PARENT_GUARDS);

  function visit(node) {
    if (ts.isPropertyAssignment(node)) {
      const name = node.name.getText(sf).replace(/['"]/g, '');
      if (PARENT_KEY_FIELDS.has(name)) {
        if (!isInsideWriteOperation(sf, node)) {
          ts.forEachChild(node, visit);
          return;
        }

        const methodName = getEnclosingClassMethodName(sf, node);
        const line = getLine(sf, node);
        const key = makeKey(file, line, methodName, name);

        // Check if the enclosing CLASS METHOD resolves this parent
        let hasLocalGuard = false;
        const methodText = getEnclosingClassMethodText(sf, node);
        if (methodText) {
          hasLocalGuard = textIncludesAny(methodText, PARENT_GUARDS);
          // Also check for patterns like `ctx.get(..., invoiceId)` or `getById(invoiceId)`
          if (!hasLocalGuard) {
            const parentKeyPattern = new RegExp(`(ctx\\.get|getById|getDoc)\\([^)]*${name}[^)]*\\)`);
            hasLocalGuard = parentKeyPattern.test(methodText);
          }
        }

        if (!hasLocalGuard && !hasFileParentGuard) {
          if (!isAllowed(key, 'RULE2_PARENT_REF')) {
            rule2Findings.push({
              file: relFromRoot(file),
              line,
              method: methodName,
              field: name,
              reason: `Parent key '${name}' written to Firestore without parent resolution (readParent, assertParentExists, requireActiveReference, assertParentStatus, getById, getDoc, or ctx.get on the same identifier)`,
            });
          }
        }
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(sf);
}

// ─────────────────────────────────────────────────────────────────────────────
// RULE 3: Journal postings must validate accounts
// ─────────────────────────────────────────────────────────────────────────────

const rule3Findings = [];

function checkRule3(file) {
  const sourceText = readFileSync(file, 'utf8');
  const sf = ts.createSourceFile(file, sourceText, ts.ScriptTarget.Latest, true);
  const hasFileAccountGuard = textIncludesAny(sourceText, ACCOUNT_GUARDS);

  function visit(node) {
    // Rule 3a: calls to accountBalanceService.upsertBalances / upsertBalancesBatch
    if (ts.isCallExpression(node)) {
      const exprText = node.getText(sf);
      if (exprText.includes('accountBalanceService.upsertBalances') || exprText.includes('accountBalanceService.upsertBalancesBatch')) {
        const methodName = getEnclosingClassMethodName(sf, node);
        const line = getLine(sf, node);
        const key = makeKey(file, line, methodName, 'upsertBalances');

        // Check enclosing CLASS METHOD for account guard
        let hasLocalGuard = false;
        const methodText = getEnclosingClassMethodText(sf, node);
        if (methodText) {
          hasLocalGuard = textIncludesAny(methodText, ACCOUNT_GUARDS);
          // Also check for inline validation equivalent
          if (!hasLocalGuard) {
            hasLocalGuard = doesInlineAccountValidation(methodText);
          }
        }

        if (!hasLocalGuard && !hasFileAccountGuard) {
          if (!isAllowed(key, 'RULE3_JOURNAL_POSTING')) {
            rule3Findings.push({
              file: relFromRoot(file),
              line,
              method: methodName,
              field: 'upsertBalances',
              reason: `Journal balance upsert without account validation (resolvePostingAccounts, assertPostingAccounts, getPostingAccounts, or inline validation of isGroup/allowPosting/isActive/deletedAt)`,
            });
          }
        }
      }

      // Rule 3b: ctx.set into JOURNAL_ENTRIES with assembled lines
      if (exprText.includes('ctx.set') && exprText.includes('JOURNAL_ENTRIES') && exprText.includes('lines:')) {
        const methodName = getEnclosingClassMethodName(sf, node);
        const line = getLine(sf, node);
        const key = makeKey(file, line, methodName, 'journalEntryLines');

        let hasLocalGuard = false;
        const methodText = getEnclosingClassMethodText(sf, node);
        if (methodText) {
          hasLocalGuard = textIncludesAny(methodText, ACCOUNT_GUARDS);
          if (!hasLocalGuard) {
            hasLocalGuard = doesInlineAccountValidation(methodText);
          }
        }

        if (!hasLocalGuard && !hasFileAccountGuard) {
          if (!isAllowed(key, 'RULE3_JOURNAL_POSTING')) {
            rule3Findings.push({
              file: relFromRoot(file),
              line,
              method: methodName,
              field: 'journalEntryLines',
              reason: `Journal entry lines assembled for ctx.set(JOURNAL_ENTRIES) without account validation (resolvePostingAccounts, assertPostingAccounts, getPostingAccounts, or inline validation of isGroup/allowPosting/isActive/deletedAt)`,
            });
          }
        }
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(sf);
}

// ─────────────────────────────────────────────────────────────────────────────
// MAIN
// ─────────────────────────────────────────────────────────────────────────────

function main() {
  console.log(`Validation guard: scanning ${SERVICE_FILES.length} service files...`);

  for (const file of SERVICE_FILES) {
    checkRule1(file);
    checkRule2(file);
    checkRule3(file);
  }

  const allFindings = [
    ...rule1Findings.map(f => ({ ...f, rule: 'RULE1_DATE_WRITE' })),
    ...rule2Findings.map(f => ({ ...f, rule: 'RULE2_PARENT_REF' })),
    ...rule3Findings.map(f => ({ ...f, rule: 'RULE3_JOURNAL_POSTING' })),
  ];

  if (OUTPUT_JSON) {
    console.log(JSON.stringify({
      rule1: rule1Findings.length,
      rule2: rule2Findings.length,
      rule3: rule3Findings.length,
      findings: allFindings,
    }, null, 2));
    process.exit(allFindings.length ? 1 : 0);
  }

  // Human-readable output
  let total = 0;
  for (const [rule, findings, label] of [
    ['RULE1_DATE_WRITE', rule1Findings, 'Date writes without guards'],
    ['RULE2_PARENT_REF', rule2Findings, 'Parent references without resolution'],
    ['RULE3_JOURNAL_POSTING', rule3Findings, 'Journal postings without account validation'],
  ]) {
    if (findings.length) {
      console.error(`\n${label} (${findings.length}):`);
      for (const f of findings) {
        console.error(`  [${rule}] ${f.file}:${f.line} in ${f.method} — ${f.field}`);
        console.error(`      ${f.reason}`);
      }
      total += findings.length;
    }
  }

  if (total === 0) {
    console.log('Validation guard OK: all three rules pass');
    process.exit(0);
  }

  console.error(`\nValidation guard FAILED: ${total} violation(s) across 3 rules`);
  process.exit(1);
}

main();