import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useReactTable, getCoreRowModel, getSortedRowModel, createColumnHelper, type SortingState } from '@tanstack/react-table';
import { paymentService } from '../../../services/PaymentService';
import { EntityPageLayout } from '../../../components/layout/EntityPageLayout';
import { DataTable } from '../../../components/data-table/DataTable';
import { StatusBadge } from '../../../components/data-display/StatusBadge';
import { FormDialog } from '../../../components/feedback/FormDialog';
import { ConfirmDialog } from '../../../components/feedback/ConfirmDialog';
import { TextAreaField } from '../../../components/forms/TextAreaField';
import { useAuthStore } from '../../../stores/authStore';
import { useToast } from '../../../components/feedback/toast/Toast';
import { toDateSafe } from '../../../lib/arLocale';
import {
  useBankStatements,
  useBankTransactions,
  useImportStatement,
  useMatchBankTransaction,
  useUnmatchBankTransaction,
  useReconcileBankTransaction,
} from '../hooks/useBankReconciliation';
import type { BankStatement, BankTransaction } from '../../../types/firebase/bank_statements';
import type { Payment } from '../../../types/firebase/payments';

/** A parsed statement line from pasted CSV. */
interface ParsedLine {
  externalId: string;
  transactionDate: Date;
  amount: number;
  description?: string;
  reference?: string;
}

/**
 * Parse pasted statement rows: date,externalId,amount,description[,reference].
 * Amounts keep their sign (negative = money out).
 */
// Display-only CSV parser exported for unit tests; no hooks or behavior.
// eslint-disable-next-line react-refresh/only-export-components
export function parseStatementCsv(raw: string): { lines: ParsedLine[]; errors: string[] } {
  const lines: ParsedLine[] = [];
  const errors: string[] = [];
  raw
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0)
    .forEach((line, idx) => {
      const parts = line.split(',').map((p) => p.trim());
      if (parts.length < 4) {
        errors.push(`السطر ${idx + 1}: متوقع 4-5 أعمدة (التاريخ, المعرف, المبلغ, الوصف, المرجع) — وجد ${parts.length}`);
        return;
      }
      const dateStr = parts[0] ?? '';
      const externalId = parts[1] ?? '';
      const amountStr = parts[2] ?? '';
      const description = parts[3] ?? '';
      const reference = parts[4] ?? '';
      const d = new Date(dateStr);
      if (Number.isNaN(d.getTime())) {
        errors.push(`السطر ${idx + 1}: تاريخ غير صالح "${dateStr}"`);
        return;
      }
      const amount = Number(amountStr);
      if (!Number.isFinite(amount) || amount === 0) {
        errors.push(`السطر ${idx + 1}: مبلغ غير صالح "${amountStr}"`);
        return;
      }
      if (!externalId) {
        errors.push(`السطر ${idx + 1}: معرف خارجي مفقود`);
        return;
      }
      lines.push({
        externalId,
        transactionDate: d,
        amount,
        description: description || undefined,
        reference: reference || undefined,
      });
    });
  return { lines, errors };
}

function fmtDate(ts: { toDate(): Date } | undefined): string {
  const d = toDateSafe(ts);
  return d ? d.toLocaleDateString('ar-EG') : '-';
}

function fmtMoney(n: number): string {
  return n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

const txStatusLabels: Record<BankTransaction['status'], string> = {
  unmatched: 'غير مطابق',
  matched: 'مطابق',
  partially_matched: 'مطابق جزئياً',
  reconciled: 'مسوّى',
};

const txColumnHelper = createColumnHelper<BankTransaction>();

/** Payment picker for an unmatched row — closest amounts first, local to the row. */
function MatchPaymentCell({ tx, onMatched }: { tx: BankTransaction; onMatched: (tx: BankTransaction, payment: Payment) => void }) {
  const { data: payments } = useQuery({
    queryKey: ['payments', { status: 'posted', pageSize: 200 }],
    queryFn: () => paymentService.listPayments({ status: 'posted', pageSize: 200 }),
  });
  const candidates = useMemo(() => {
    const txAbs = Math.abs(tx.amount);
    return [...(payments?.data ?? [])]
      .sort((a, b) => Math.abs(Math.abs(a.baseAmount) - txAbs) - Math.abs(Math.abs(b.baseAmount) - txAbs))
      .slice(0, 10);
  }, [payments, tx.amount]);

  return (
    <select
      aria-label={`مطابقة الحركة ${tx.externalId} مع سداد`}
      value=""
      onChange={(e) => {
        const p = candidates.find((c) => c.id === e.target.value);
        if (p) onMatched(tx, p);
      }}
      className="h-7 max-w-56 rounded-md border bg-background px-1.5 text-xs"
    >
      <option value="">مطابقة مع سداد…</option>
      {candidates.map((p) => (
        <option key={p.id} value={p.id}>
          {p.paymentNumber} — {p.counterpartyName} — {fmtMoney(Math.abs(p.baseAmount))}
        </option>
      ))}
    </select>
  );
}

export default function BankReconciliationPage() {
  const { hasPermission, user } = useAuthStore();
  const canWrite = hasPermission('accounting:write');
  const canPost = hasPermission('accounting:post');
  const { toast } = useToast();

  const { data: statements, isLoading, refetch } = useBankStatements();
  const [selectedStatementId, setSelectedStatementId] = useState<string | null>(null);
  const { data: transactions, isLoading: txLoading } = useBankTransactions(selectedStatementId);

  const importStatement = useImportStatement();
  const matchTx = useMatchBankTransaction();
  const unmatchTx = useUnmatchBankTransaction();
  const reconcileTx = useReconcileBankTransaction();

  const [sorting, setSorting] = useState<SortingState>([]);
  const [importOpen, setImportOpen] = useState(false);
  const [importAccountId, setImportAccountId] = useState('');
  const [importDate, setImportDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [importText, setImportText] = useState('');
  const parsed = useMemo(() => parseStatementCsv(importText), [importText]);

  const [unmatchTarget, setUnmatchTarget] = useState<BankTransaction | null>(null);
  const [reconcileTarget, setReconcileTarget] = useState<BankTransaction | null>(null);

  const selectedStatement = statements?.find((s) => s.id === selectedStatementId) ?? null;

  const handleMatch = (tx: BankTransaction, payment: Payment) => {
    matchTx.mutate(
      { bankTransactionId: tx.id, paymentId: payment.id },
      {
        onError: (e) => {
          toast({ type: 'error', title: 'خطأ', description: e instanceof Error ? e.message : 'فشلت المطابقة' });
        },
      },
    );
  };

  const handleImport = () => {
    if (!importAccountId || parsed.lines.length === 0) return;
    importStatement.mutate(
      {
        data: {
          bankAccountId: importAccountId,
          statementDate: new Date(importDate),
          transactions: parsed.lines,
        },
        importedBy: user?.id ?? '',
      },
      {
        onSuccess: () => {
          setImportOpen(false);
          setImportText('');
          setImportAccountId('');
        },
      },
    );
  };

  const columns = useMemo(
    () => [
      txColumnHelper.accessor((t) => toDateSafe(t.transactionDate)?.getTime() ?? 0, {
        id: 'date',
        header: 'التاريخ',
        cell: (info) => fmtDate(info.row.original.transactionDate),
      }),
      txColumnHelper.accessor('externalId', { header: 'المعرف' }),
      txColumnHelper.accessor((t) => t.description ?? '', {
        id: 'description',
        header: 'الوصف',
        cell: (info) => <span className="whitespace-pre-wrap">{info.row.original.description ?? '-'}</span>,
      }),
      txColumnHelper.accessor((t) => t.reference ?? '', {
        id: 'reference',
        header: 'المرجع',
        cell: (info) => info.row.original.reference ?? '-',
      }),
      txColumnHelper.accessor('amount', {
        header: 'المبلغ',
        cell: (info) => (
          <span className={info.row.original.amount < 0 ? 'text-red-600 dark:text-red-400' : 'text-emerald-700 dark:text-emerald-400'}>
            {fmtMoney(info.row.original.amount)}
          </span>
        ),
      }),
      txColumnHelper.accessor('status', {
        header: 'الحالة',
        cell: (info) => <StatusBadge status={txStatusLabels[info.row.original.status]} />,
      }),
      txColumnHelper.display({
        id: 'match',
        header: 'المطابقة',
        cell: (info) => {
          const t = info.row.original;
          if (t.status === 'unmatched' && canWrite) {
            return <MatchPaymentCell tx={t} onMatched={handleMatch} />;
          }
          if (t.matchedPaymentId) {
            return <span className="text-xs text-muted-foreground">مرتبط بسداد</span>;
          }
          return <span>-</span>;
        },
      }),
      txColumnHelper.display({
        id: 'actions',
        header: 'إجراءات',
        cell: (info) => {
          const t = info.row.original;
          if (t.status === 'unmatched') return null;
          return (
            <div className="flex items-center gap-2">
              {canWrite && t.status !== 'reconciled' && (
                <button
                  onClick={() => setUnmatchTarget(t)}
                  className="text-xs text-amber-700 hover:underline"
                >
                  فك
                </button>
              )}
              {canPost && (t.status === 'matched' || t.status === 'partially_matched') && (
                <button
                  onClick={() => setReconcileTarget(t)}
                  className="text-xs text-emerald-700 dark:text-emerald-400 hover:underline"
                >
                  تسوية
                </button>
              )}
              {t.status === 'reconciled' && <span className="text-xs text-muted-foreground">مقفلة</span>}
            </div>
          );
        },
      }),
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [canWrite, canPost],
  );

  const table = useReactTable({
    data: transactions ?? [],
    columns,
    state: { sorting },
    onSortingChange: setSorting,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
  });

  return (
    <EntityPageLayout
      title="تسوية البنك"
      description="استيراد كشوف البنك ومطابقة الحركات البنكية مع السداديات المسجلة"
      actions={
        canWrite ? (
          <button
            onClick={() => setImportOpen(true)}
            className="inline-flex h-9 items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90"
          >
            استيراد كشف بنكي
          </button>
        ) : null
      }
    >
      {/* Statement selector */}
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <select
          aria-label="اختيار كشف البنك"
          value={selectedStatementId ?? ''}
          onChange={(e) => setSelectedStatementId(e.target.value || null)}
          className="h-9 min-w-64 rounded-md border bg-background px-3 py-2 text-sm"
        >
          <option value="">اختر كشف بنكي…</option>
          {(statements ?? []).map((s: BankStatement) => (
            <option key={s.id} value={s.id}>
              {s.statementNumber} — {s.bankAccountName} — {fmtDate(s.statementDate)} ({s.transactionCount} حركة)
            </option>
          ))}
        </select>
        {selectedStatement && (
          <div className="flex items-center gap-3 text-sm text-muted-foreground">
            <span>إجمالي الكشف: {fmtMoney(selectedStatement.totalAmount)}</span>
            <span>عدد الحركات: {selectedStatement.transactionCount}</span>
          </div>
        )}
      </div>

      <DataTable
        table={table}
        isLoading={isLoading || txLoading}
        emptyMessage={selectedStatementId ? 'لا توجد حركات في هذا الكشف.' : 'اختر كشف بنك لعرض حركاته.'}
        onRefresh={refetch}
        ariaLabel="حركات كشف البنك"
      />

      {/* Import dialog */}
      <FormDialog
        open={importOpen}
        onOpenChange={setImportOpen}
        title="استيراد كشف بنكي"
        description="الصق سطور الكشف: التاريخ, المعرف الخارجي, المبلغ, الوصف, المرجع — المبالغ السالبة تعني صرفاً."
        isLoading={importStatement.isPending}
        error={importText && parsed.errors.length > 0 ? parsed.errors.slice(0, 3).join('؛ ') : null}
        onSave={handleImport}
        saveLabel={`استيراد (${parsed.lines.length} سطر)`}
      >
        <div className="space-y-3">
          <label className="block text-sm font-medium">
            حساب البنك
            <input
              value={importAccountId}
              onChange={(e) => setImportAccountId(e.target.value)}
              placeholder="معرف حساب البنك (مطابق لحساب البنك في دليل الحسابات)"
              className="mt-1 h-9 w-full rounded-md border bg-background px-3 text-sm"
            />
          </label>
          <label className="block text-sm font-medium">
            تاريخ الكشف
            <input
              type="date"
              value={importDate}
              onChange={(e) => setImportDate(e.target.value)}
              className="mt-1 h-9 w-full rounded-md border bg-background px-3 text-sm"
            />
          </label>
          <TextAreaField
            label="سطور الكشف (CSV)"
            rows={10}
            value={importText}
            onChange={(e) => setImportText(e.target.value)}
            placeholder={'2026-09-01,TX001,1500.00,إيداع عميل,REF-12\n2026-09-02,TX002,-320.50,رسوم بنكية,'}
          />
          {importText && parsed.lines.length > 0 && (
            <p className="text-xs text-muted-foreground">
              {parsed.lines.length} سطر صالح جاهز للاستيراد
              {parsed.errors.length > 0 ? ` — ${parsed.errors.length} سطر به أخطاء` : ''}
            </p>
          )}
        </div>
      </FormDialog>

      {/* Unmatch confirm */}
      <ConfirmDialog
        open={!!unmatchTarget}
        onOpenChange={(open) => { if (!open) setUnmatchTarget(null); }}
        title="فك مطابقة"
        description={unmatchTarget ? `فك مطابقة الحركة ${unmatchTarget.externalId}؟ سيعود السداد المرتبط إلى حالة مرحّل.` : ''}
        onConfirm={() => {
          if (unmatchTarget) unmatchTx.mutate(unmatchTarget.id);
          setUnmatchTarget(null);
        }}
        confirmLabel="فك المطابقة"
        isLoading={unmatchTx.isPending}
      />

      {/* Reconcile confirm */}
      <ConfirmDialog
        open={!!reconcileTarget}
        onOpenChange={(open) => { if (!open) setReconcileTarget(null); }}
        title="تسوية نهائية"
        description={reconcileTarget ? `اعتماد الحركة ${reconcileTarget.externalId} كمسوّاة؟ لا يمكن فك المطابقة بعد التسوية.` : ''}
        onConfirm={() => {
          if (reconcileTarget) reconcileTx.mutate({ bankTransactionId: reconcileTarget.id, reconciledBy: user?.id ?? '' });
          setReconcileTarget(null);
        }}
        confirmLabel="تسوية"
        isLoading={reconcileTx.isPending}
      />
    </EntityPageLayout>
  );
}
