// Backfill `employees.payrollExpenseAccountId` on employees that predate the field.
//
// Why this exists
// ---------------
// Salary expense is now a property of the INDIVIDUAL, not of the company:
//
//   - direct / production labour  -> the manufacturing expense account
//   - administrative staff       -> the operating expense account
//
// A single global `accounting_settings.defaultPayrollExpenseAccountId` cannot
// express that, so `Employee.payrollExpenseAccountId` carries the choice and a
// payroll run emits one salary-expense debit per distinct account. The employee
// form requires the field, and `PayrollService.approveRun` refuses a run whose
// employees are unassigned (by name) rather than falling back to a default —
// because that fallback is precisely the mis-booking this change removes.
//
// Employee documents written before the field existed therefore have no value,
// and until this script runs, approving payroll for them is blocked. This
// script seeds the field from the company's existing payroll-expense setting so
// the current (pre-change) behaviour is preserved exactly for existing staff:
// their gross keeps landing in the account it always landed in. Re-pointing the
// manufacturing and administrative staff afterwards is then an ordinary edit on
// the employee record — the whole point of the feature.
//
// Nothing is invented: with no `defaultPayrollExpenseAccountId` configured the
// script reports the employees it cannot seed and writes NOTHING, rather than
// guessing an account code. Those employees must be assigned by hand before
// payroll can be approved.
//
// Modelled on scripts/backfill-role-isactive.ts: same credential resolution
// order, same --dry-run convention, same "would write"/"unchanged" logging, same
// `set(..., { merge: true })` field-preservation idiom.
//
// This script has NOT been executed against production. Run it yourself:
//   node --experimental-strip-types scripts/backfill-employee-payroll-account.ts --dry-run
//   node --experimental-strip-types scripts/backfill-employee-payroll-account.ts
import { readFileSync } from 'node:fs';
import { cert, getApps, initializeApp, type ServiceAccount } from 'firebase-admin/app';
import { getFirestore, type Firestore } from 'firebase-admin/firestore';

const EMPLOYEES = 'employees';
const SETTINGS = 'accounting_settings';
const SETTINGS_DOC = 'default';
const DEFAULT_PROJECT = 'elhamd-erp-b755a';

function argValue(flag: string): string | null {
  const index = process.argv.indexOf(flag);
  if (index === -1) return null;
  return process.argv[index + 1] ?? null;
}

const DRY_RUN = process.argv.includes('--dry-run');

function projectId(): string {
  return argValue('--project') ?? process.env.FIREBASE_PROJECT_ID ?? DEFAULT_PROJECT;
}

function initialize(): void {
  if (getApps().length) return;

  const inline = process.env.FIREBASE_SERVICE_ACCOUNT;
  if (inline) {
    const parsed = JSON.parse(inline) as ServiceAccount;
    initializeApp({ credential: cert(parsed), projectId: argValue('--project') ?? parsed.project_id });
    return;
  }

  const keyFile = process.env.GOOGLE_APPLICATION_CREDENTIALS;
  if (keyFile) {
    const parsed = JSON.parse(readFileSync(keyFile, 'utf-8')) as ServiceAccount;
    initializeApp({ credential: cert(parsed), projectId: argValue('--project') ?? parsed.project_id });
    return;
  }

  initializeApp({ projectId: projectId() });
}

async function backfill(db: Firestore): Promise<void> {
  const settingsDoc = await db.collection(SETTINGS).doc(SETTINGS_DOC).get();
  const accountId =
    ((settingsDoc.data() ?? {}) as Record<string, unknown>).defaultPayrollExpenseAccountId;

  if (typeof accountId !== 'string' || !accountId.trim()) {
    console.error(
      `No \`${SETTINGS}/${SETTINGS_DOC}.defaultPayrollExpenseAccountId\` is configured.\n`
      + 'Nothing was written. Set that account in Accounting Settings (the payroll\n'
      + 'section, "حساب مصروف الرواتب الافتراضي") and re-run, or assign each employee\n'
      + 'their account by hand in the Employees page.',
    );
    process.exitCode = 1;
    return;
  }

  const accountDoc = await db.collection('accounts').doc(accountId).get();
  const account = (accountDoc.data() ?? {}) as Record<string, unknown>;
  if (!accountDoc.exists) {
    console.error(
      `The configured defaultPayrollExpenseAccountId "${accountId}" is not a document in \`accounts\`.\n`
      + 'Nothing was written — pointing every employee at a missing account would block\n'
      + 'payroll instead of fixing it.',
    );
    process.exitCode = 1;
    return;
  }
  if (account.accountType !== 'expense' || account.isGroup === true || account.allowPosting === false) {
    console.error(
      `The configured defaultPayrollExpenseAccountId "${accountId}" (${String(account.code)} `
      + `${String(account.name)}) is not a postable leaf expense account.\n`
      + 'Nothing was written — EmployeesService would reject this same account.',
    );
    process.exitCode = 1;
    return;
  }

  const employeeSnapshot = await db.collection(EMPLOYEES).get();
  let written = 0;
  let unchanged = 0;
  let softDeleted = 0;

  for (const employeeDoc of employeeSnapshot.docs) {
    const data = (employeeDoc.data() ?? {}) as Record<string, unknown>;

    if (data.deletedAt != null) {
      softDeleted += 1;
      continue;
    }
    if (typeof data.payrollExpenseAccountId === 'string' && data.payrollExpenseAccountId.trim()) {
      unchanged += 1;
      console.log(`  = ${employeeDoc.id} (${String(data.fullName ?? '')}) — already assigned, left alone`);
      continue;
    }

    console.log(
      `  ${DRY_RUN ? 'would write' : 'wrote'} ${employeeDoc.id} `
      + `(${String(data.fullName ?? '')}) -> ${String(account.code)} ${String(account.name)}`,
    );
    if (DRY_RUN) {
      written += 1;
      continue;
    }

    // Merge, and write ONLY this field: every other field on an employee
    // document is load-bearing (salary, userId binding, status) and
    // `employees` has no field whitelist in firestore.rules, so a whole-document
    // `set` could silently drop something this script never meant to touch.
    await employeeDoc.ref.set({ payrollExpenseAccountId: accountId }, { merge: true });
    written += 1;
  }

  console.log(
    `${DRY_RUN ? 'dry run: ' : ''}${employeeSnapshot.size} employees scanned, `
    + `${unchanged} already assigned, ${softDeleted} soft-deleted (skipped), ${written} ${DRY_RUN ? 'to write' : 'written'}`,
  );
  if (!DRY_RUN && written > 0) {
    console.log(
      `\nReview the manufacturing vs administrative split now: open each employee in the\n`
      + `Employees page and set the ones who should hit a different salary account. Until\n`
      + `then every employee carries the company's previous, single payroll account.`,
    );
  }
}

async function main(): Promise<void> {
  initialize();
  console.log(
    `Backfilling ${EMPLOYEES}.payrollExpenseAccountId in project ${projectId()}${DRY_RUN ? ' (dry run)' : ''}`,
  );
  await backfill(getFirestore());
}

main().catch((err: unknown) => {
  console.error(
    'employee payroll account backfill failed:',
    err instanceof Error ? err.message : err,
  );
  process.exitCode = 1;
});
