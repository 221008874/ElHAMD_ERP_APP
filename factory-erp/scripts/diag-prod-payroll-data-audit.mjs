// READ-ONLY: audit the PROD documents the owner's payroll/employees action
// touches, field-for-field against the firestore.rules validators:
//   employees            -> validEmployeeSchema + validCreate/UpdateMetadata
//   payroll_runs         -> validPayrollRunSchema + validPayrollApprovedImmutable
//   accounting_settings  -> validAccountingSettingsKeys/AccountRefs
// Any missing/ill-typed required key on an EXISTING document makes every future
// update of that document deny — including an owner's.
import fs from 'node:fs';
import { initializeApp, cert } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';

const sa = JSON.parse(fs.readFileSync(new URL('./service-account.json', import.meta.url), 'utf8'));
initializeApp({ credential: cert(sa), projectId: 'elhamd-erp-b755a' });
const db = getFirestore();

const isTs = (v) => v !== null && v !== undefined && typeof v?.toMillis === 'function';

console.log('== employees ==');
const empSnap = await db.collection('employees').get();
for (const d of empSnap.docs) {
  const v = d.data();
  const problems = [];
  for (const k of ['code', 'userId', 'fullName']) {
    if (typeof v[k] !== 'string' || !v[k]) problems.push(`${k}:${JSON.stringify(v[k] ?? null)}`);
  }
  if (!isTs(v.hireDate)) problems.push(`hireDate:${JSON.stringify(v.hireDate ?? null)}`);
  if (!['active', 'on_leave', 'inactive', 'terminated'].includes(v.status)) problems.push(`status:${JSON.stringify(v.status ?? null)}`);
  if (typeof v.salary?.basic !== 'number' || v.salary?.basic < 0) problems.push(`salary.basic:${JSON.stringify(v.salary?.basic ?? null)}`);
  if (typeof v.isActive !== 'boolean') problems.push(`isActive:${JSON.stringify(v.isActive ?? null)}`);
  if (!('deletedAt' in v)) problems.push('deletedAt:ABSENT');
  console.log(JSON.stringify({
    id: d.id.slice(0, 10) + '…', code: v.code, userIdSet: !!v.userId, status: v.status,
    hasPayrollAccount: 'payrollExpenseAccountId' in v,
    problems: problems.length ? problems : 'OK',
  }));
}

console.log('== payroll_runs ==');
const runSnap = await db.collection('payroll_runs').get();
for (const d of runSnap.docs) {
  const v = d.data();
  const problems = [];
  if (typeof v.runNumber !== 'string' || !v.runNumber) problems.push('runNumber');
  if (!/^[0-9]{4}-[0-9]{2}$/.test(v.period ?? '')) problems.push(`period:${JSON.stringify(v.period ?? null)}`);
  if (!isTs(v.payDate)) problems.push(`payDate:${isTs(v.payDate) ? 'x' : JSON.stringify(v.payDate ?? null)}`);
  if (!['draft', 'approved'].includes(v.status)) problems.push(`status:${JSON.stringify(v.status ?? null)}`);
  if (typeof v.currency !== 'string' || !v.currency) problems.push('currency');
  if (!Array.isArray(v.payslips)) problems.push('payslips');
  if (typeof v.totals !== 'object' || !['employeeCount', 'grossTotal', 'netTotal'].every((k) => k in (v.totals ?? {}))) problems.push(`totals:${JSON.stringify(v.totals ?? null)}`);
  if (typeof v.isActive !== 'boolean') problems.push('isActive');
  if (!('deletedAt' in v)) problems.push('deletedAt:ABSENT');
  if (!isTs(v.createdAt)) problems.push('createdAt');
  if (typeof v.createdBy !== 'string' || !v.createdBy) problems.push('createdBy');
  console.log(JSON.stringify({
    id: d.id.slice(0, 12) + '…', runNumber: v.runNumber, status: v.status, period: v.period,
    updatedBy: v.updatedBy ?? null, problems: problems.length ? problems : 'OK',
  }));
}

console.log('== accounting_settings ==');
const SETTINGS_KEYS = new Set([
  'currency', 'fiscalYearStartMonth', 'autoPostEnabled', 'updatedBy', 'updatedAt',
  'createdAt', 'createdBy',
  'defaultCashAccountId', 'defaultBankAccountId',
  'defaultReceivablesAccountId', 'defaultPayablesAccountId',
  'defaultInventoryAccountId', 'defaultRetainedEarningsAccountId',
  'defaultRevenueAccountId', 'defaultCostOfGoodsSoldAccountId',
  'defaultWorkInProgressAccountId', 'defaultFinishedGoodsAccountId',
  'defaultLaborClearingAccountId', 'defaultManufacturingOverheadAccountId',
  'defaultScrapAccountId', 'defaultProductionVarianceAccountId',
  'defaultAccumulatedDepreciationAccountId', 'defaultDepreciationExpenseAccountId',
  'defaultDisposalGainLossAccountId', 'defaultVatReceivableAccountId',
  'defaultVatPayableAccountId', 'defaultExchangeGainLossAccountId',
  'defaultPayrollExpenseAccountId', 'defaultPayrollBenefitsExpenseAccountId',
  'defaultPayrollPayableAccountId',
  'payrollSocialInsuranceEmployeeRate', 'payrollSocialInsuranceEmployerRate',
  'payrollDeductAbsence', 'payrollOvertimeMultiplier',
]);
const setSnap = await db.collection('accounting_settings').get();
for (const d of setSnap.docs) {
  const v = d.data();
  const extra = Object.keys(v).filter((k) => !SETTINGS_KEYS.has(k));
  const missingRefs = [];
  for (const [k, id] of Object.entries(v)) {
    if (k.startsWith('default') && k.endsWith('AccountId')) {
      if (typeof id !== 'string' || !id) { missingRefs.push(`${k}:${JSON.stringify(id ?? null)}`); continue; }
      const acc = await db.collection('accounts').doc(id).get();
      if (!acc.exists) missingRefs.push(`${k}:ACCOUNT_MISSING`);
      else {
        const a = acc.data();
        if (a.allowPosting !== true || a.isGroup === true || a.isActive === false || a.deletedAt) {
          missingRefs.push(`${k}:NOT_POSTABLE(group=${a.isGroup},posting=${a.allowPosting},active=${a.isActive},deleted=${!!a.deletedAt})`);
        }
      }
    }
  }
  console.log(JSON.stringify({
    id: d.id.slice(0, 12) + '…',
    extraKeys: extra.length ? extra : 'none',
    mappingProblems: missingRefs.length ? missingRefs : 'OK',
    payrollMappingsPresent: ['defaultPayrollExpenseAccountId', 'defaultPayrollPayableAccountId'].filter((k) => k in v),
  }));
}

console.log('DATA_AUDIT_DONE');
