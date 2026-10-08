import { useMemo, useState, useCallback } from 'react';
import {
  useReactTable,
  getCoreRowModel,
  type ColumnDef,
} from '@tanstack/react-table';
import { useAuthStore } from '../../../stores/authStore';
import { PageTemplate } from '../../../components/page/PageTemplate';
import { ActionsMenu } from '../../../components/data-table/ActionsMenu';
import { StatusBadge } from '../../../components/data-display/StatusBadge';
import { TextField } from '../../../components/forms/TextField';
import { useToast } from '../../../components/feedback/toast/Toast';
import { useChartOfAccounts } from '../../accounting/hooks/useAccounts';
import {
  useAccountingSettings,
  useApprovePayrollRun,
  useCreatePayrollDraft,
  usePayrollRuns,
  useRecomputePayrollDraft,
  useUpdatePayslip,
} from '../../../hooks/usePayroll';
import { payrollPeriodKey, type PayrollRun } from '../../../types/firebase/payroll_runs';
import { arDate, fmtNum as arNum } from '../../../lib/arLocale';
import { toUserMessage } from '../../../lib/errorMessages';

const money = (value: number, currency?: string) =>
  // ar-EG via arLocale; this was 'en-US', so payroll figures rendered Latin digits
  // inside Arabic tables.
  `${arNum(value, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}${currency ? ` ${currency}` : ''}`;

/**
 * Payroll runs.
 *
 * Two steps by design: a run is created as a DRAFT (`hr:write`) so its payslips
 * can be reviewed, then APPROVED (`hr:approve`) — the moment the money moves and
 * the journal entry posts. Approval is not editable afterwards because it is not
 * editable in the ledger either; a correction is a new run.
 */
export default function PayrollPage() {
  const [period, setPeriod] = useState(() => payrollPeriodKey(new Date()));
  const [payDate, setPayDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [confirmApprove, setConfirmApprove] = useState<string | null>(null);
  const [editingSlip, setEditingSlip] = useState<string | null>(null);
  const [deduction, setDeduction] = useState('');
  const [addition, setAddition] = useState('');

  const { user, hasPermission } = useAuthStore();
  const canWrite = hasPermission('hr:write');
  const canApprove = hasPermission('hr:approve');
  const { toast } = useToast();

  const { data: runs, isLoading, error, refetch } = usePayrollRuns();
  const { data: settings } = useAccountingSettings();
  // Only needed to render the payslip's salary-expense account as a NAME. The
  // payslip carries the id, and this page must never display a document id.
  const { data: chart } = useChartOfAccounts();
  const accountNameFor = useCallback(
    (id: string | undefined) => {
      if (!id) return 'غير محدد';
      return (chart ?? []).find((a) => a.id === id)?.name ?? 'حساب غير متاح';
    },
    [chart],
  );
  const createDraft = useCreatePayrollDraft();
  const recompute = useRecomputePayrollDraft();
  const approve = useApprovePayrollRun();
  const updateSlip = useUpdatePayslip();

  const selected = useMemo<PayrollRun | null>(
    () => runs?.find((run) => run.id === selectedId) ?? null,
    [runs, selectedId],
  );

  // Stated up front rather than as a failure on submit: an approval that cannot
  // post should be discovered before the user reviews 40 payslips.
  const payrollConfigured = Boolean(
    settings?.defaultPayrollExpenseAccountId && settings?.defaultPayrollPayableAccountId,
  );
  const autoPostOn = settings?.autoPostEnabled === true;
  const ratesUnset =
    settings?.payrollSocialInsuranceEmployeeRate === undefined
    || settings?.payrollSocialInsuranceEmployerRate === undefined;

  const handleCreate = useCallback(async () => {
    try {
      const run = await createDraft.mutateAsync({
        period,
        payDate: new Date(payDate),
        userId: user?.id ?? '',
        userEmail: user?.email ?? '',
      });
      setSelectedId(run.id);
      toast({ type: 'success', title: 'تم الإنشاء', description: `تم إنشاء كشف الرواتب ${run.runNumber} كمسودة.` });
    } catch (e) {
      toast({ type: 'error', title: 'خطأ', description: toUserMessage(e, { fallback: 'فشل إنشاء كشف الرواتب.' }) });
    }
  }, [createDraft, period, payDate, user, toast]);

  const handleRecompute = useCallback(async (runId: string) => {
    try {
      await recompute.mutateAsync({ runId, userId: user?.id ?? '', userEmail: user?.email ?? '' });
      toast({ type: 'success', title: 'تم', description: 'تم إعادة الاحتساب من الرواتب والحضور الحالية.' });
    } catch (e) {
      toast({ type: 'error', title: 'خطأ', description: toUserMessage(e, { fallback: 'فشل إعادة الاحتساب.' }) });
    }
  }, [recompute, user, toast]);

  const handleApprove = useCallback(async () => {
    if (!confirmApprove) return;
    try {
      await approve.mutateAsync({ runId: confirmApprove, userId: user?.id ?? '', userEmail: user?.email ?? '' });
      toast({ type: 'success', title: 'تم الاعتماد', description: 'تم اعتماد الكشف وترحيل القيد المحاسبي.' });
      setConfirmApprove(null);
    } catch (e) {
      toast({ type: 'error', title: 'خطأ', description: toUserMessage(e, { fallback: 'فشل اعتماد الكشف.' }) });
    }
  }, [confirmApprove, approve, user, toast]);

  const handleSaveSlip = useCallback(async () => {
    if (!selected || !editingSlip) return;
    try {
      await updateSlip.mutateAsync({
        runId: selected.id,
        payslipId: editingSlip,
        adjustments: {
          otherDeduction: Number(deduction) || 0,
          otherAddition: Number(addition) || 0,
        },
        userId: user?.id ?? '',
        userEmail: user?.email ?? '',
      });
      setEditingSlip(null);
      toast({ type: 'success', title: 'تم الحفظ', description: 'تم تحديث قسيمة الراتب.' });
    } catch (e) {
      toast({ type: 'error', title: 'خطأ', description: toUserMessage(e, { fallback: 'فشل تحديث قسيمة الراتب.' }) });
    }
  }, [selected, editingSlip, deduction, addition, updateSlip, user, toast]);

  const columns = useMemo<ColumnDef<PayrollRun>[]>(() => [
    { id: 'runNumber', header: 'رقم الكشف', cell: ({ row }) => row.original.runNumber },
    { id: 'period', header: 'الفترة', cell: ({ row }) => row.original.period },
    {
      id: 'net',
      header: 'الصافي',
      cell: ({ row }) => money(row.original.totals?.netTotal ?? 0, row.original.currency),
    },
    {
      id: 'status',
      header: 'الحالة',
      cell: ({ row }) => <StatusBadge status={row.original.status === 'approved' ? 'posted' : 'draft'} />,
    },
    {
      id: 'actions',
      header: '',
      cell: ({ row }) => {
        const run = row.original;
        const items: Array<{ label: string; onClick: () => void; variant?: 'default' | 'destructive' }> = [
          { label: 'عرض', onClick: () => setSelectedId(run.id) },
        ];
        if (canWrite && run.status === 'draft') {
          items.push({ label: 'إعادة احتساب', onClick: () => { setSelectedId(run.id); void handleRecompute(run.id); } });
        }
        if (canApprove && run.status === 'draft') {
          items.push({ label: 'اعتماد وترحيل', onClick: () => { setSelectedId(run.id); setConfirmApprove(run.id); } });
        }
        return <ActionsMenu items={items} />;
      },
    },
  ], [canWrite, canApprove, handleRecompute]);

  const table = useReactTable({
    data: runs ?? [],
    columns,
    getCoreRowModel: getCoreRowModel(),
  });

  const editingPayslip = selected?.payslips.find((item) => item.id === editingSlip) ?? null;

  return (
    <PageTemplate<PayrollRun>
      title="كشوف الرواتب"
      description="إنشاء كشف رواتب شهري، مراجعته، ثم اعتماده وترحيله محاسبياً"
      actions={
        <div className="flex flex-wrap items-end gap-2">
          <label className="flex flex-col gap-1 text-xs">
            <span>الفترة</span>
            <input
              type="month"
              value={period}
              onChange={(event) => setPeriod(event.target.value)}
              className="rounded-md border px-2 py-1.5 text-sm"
            />
          </label>
          <label className="flex flex-col gap-1 text-xs">
            <span>تاريخ الاستحقاق</span>
            <input
              type="date"
              value={payDate}
              onChange={(event) => setPayDate(event.target.value)}
              className="rounded-md border px-2 py-1.5 text-sm"
            />
          </label>
          {canWrite && (
            <button
              type="button"
              onClick={handleCreate}
              disabled={createDraft.isPending}
              className="rounded-md bg-primary px-3 py-2 text-sm font-medium text-primary-foreground disabled:opacity-50"
            >
              {createDraft.isPending ? 'جارٍ الإنشاء...' : 'إنشاء كشف رواتب'}
            </button>
          )}
        </div>
      }
      createLabel="تعديل"
      dialogTitle="تعديل قسيمة الراتب"
      canCreate={false}
      createOpen={editingSlip !== null}
      onOpenChange={(open) => { if (!open) setEditingSlip(null); }}
      onSave={handleSaveSlip}
      createLoading={updateSlip.isPending}
      createChildren={
        editingPayslip ? (
          <div className="space-y-3">
            <p className="text-sm text-muted-foreground">
              {editingPayslip.employeeName} — الصافي الحالي{' '}
              {money(editingPayslip.netPay, editingPayslip.currency)}
            </p>
            <TextField label="خصم آخر" type="number" value={deduction} onChange={(e) => setDeduction(e.target.value)} />
            <TextField label="بدل آخر" type="number" value={addition} onChange={(e) => setAddition(e.target.value)} />
          </div>
        ) : null
      }
      confirmOpen={confirmApprove !== null}
      confirmTitle="اعتماد كشف الرواتب"
      confirmDescription="سيتم اعتماد الكشف وترحيل قيد محاسبي (مصروف الرواتب / الرواتب المستحقة). لا يمكن التراجع بعد الاعتماد."
      confirmLabel="اعتماد وترحيل"
      onConfirm={handleApprove}
      confirmLoading={approve.isPending}
      onConfirmClose={() => setConfirmApprove(null)}
      searchValue=""
      onSearchChange={() => undefined}
      table={table}
      isLoading={isLoading}
      error={error instanceof Error ? error : null}
      onRefresh={refetch}
      pageIndex={0}
      pageCount={1}
      pageSize={Math.max(runs?.length ?? 0, 1)}
      onPageChange={() => undefined}
      extra={
        <div className="space-y-3">
          {!payrollConfigured && (
            <p className="rounded-md bg-muted p-3 text-sm text-muted-foreground">
              العرض للقراءة فقط: يجب تعريف حساب مصروف الرواتب وحساب الرواتب المستحقة من
              إعدادات المحاسبة قبل اعتماد أي كشف رواتب.
            </p>
          )}
          {payrollConfigured && !autoPostOn && (
            <p className="rounded-md bg-muted p-3 text-sm text-muted-foreground">
              الترحيل التلقائي معطّل — لن يمكن اعتماد كشف الرواتب.
            </p>
          )}
          {payrollConfigured && autoPostOn && ratesUnset && (
            <p className="rounded-md bg-muted p-3 text-sm text-muted-foreground">
              لم تُحدَّد نسب الاشتراكات — سيُحتسب صافي الراتب دون خصم أي اشتراك.
            </p>
          )}
          {selected && (
            <div className="rounded-md border p-3">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <span className="text-sm font-medium">{selected.runNumber} — {selected.period}</span>
                <StatusBadge status={selected.status === 'approved' ? 'posted' : 'draft'} />
              </div>
              <div className="mb-3 grid grid-cols-2 gap-2 text-sm md:grid-cols-4">
                <span>الموظفون: {selected.totals?.employeeCount ?? 0}</span>
                <span>الإجمالي: {money(selected.totals?.grossTotal ?? 0, selected.currency)}</span>
                <span>الخصومات: {money(selected.totals?.deductionTotal ?? 0, selected.currency)}</span>
                <span>الصافي: {money(selected.totals?.netTotal ?? 0, selected.currency)}</span>
              </div>
              {selected.status === 'approved' && (
                <p className="mb-2 text-xs text-muted-foreground">
                  معتمد بتاريخ {arDate(selected.approvedAt, '-')} — القيد رقم {selected.entryNumber ?? '-'}
                </p>
              )}
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b text-start">
                    <th className="p-2">الموظف</th>
                    <th className="p-2">الإجمالي</th>
                    <th className="p-2">غياب</th>
                    <th className="p-2">اشتراك</th>
                    <th className="p-2">خصم/بدل</th>
                    <th className="p-2">الصافي</th>
                    <th className="p-2">حساب المصروف</th>
                    <th className="p-2" />
                  </tr>
                </thead>
                <tbody>
                  {selected.payslips.map((item) => (
                    <tr key={item.id} className="border-b last:border-0">
                      <td className="p-2">{item.employeeName}</td>
                      <td className="p-2">{money(item.grossPay, item.currency)}</td>
                      <td className="p-2">
                        {item.daysAbsent > 0
                          ? `${item.daysAbsent} يوم · ${money(item.absenceDeduction, item.currency)}`
                          : '-'}
                      </td>
                      <td className="p-2">{money(item.employeeInsurance, item.currency)}</td>
                      <td className="p-2">{money(item.otherDeduction - item.otherAddition, item.currency)}</td>
                      <td className="p-2 font-medium">{money(item.netPay, item.currency)}</td>
                      {/* Which expense account this gross will be charged to. Shown
                          per payslip on purpose: it is the only place the split
                          between manufacturing and operational salary cost is
                          visible BEFORE approval, and approval is the moment it
                          becomes a permanent accounting fact. Rendered from the
                          payslip's snapshot, not the live employee, so a run
                          drafted before a re-classification still shows what it
                          will actually post. */}
                      <td className="p-2">
                        <span className={item.payrollExpenseAccountId ? 'block max-w-[180px] truncate' : 'text-destructive'}>
                          {accountNameFor(item.payrollExpenseAccountId)}
                        </span>
                      </td>
                      <td className="p-2">
                        {canWrite && selected.status === 'draft' && (
                          <button
                            type="button"
                            className="text-xs underline"
                            onClick={() => {
                              setEditingSlip(item.id);
                              setDeduction(String(item.otherDeduction || ''));
                              setAddition(String(item.otherAddition || ''));
                            }}
                          >
                            تعديل
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      }
    />
  );
}