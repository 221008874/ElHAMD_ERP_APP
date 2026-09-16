import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useFiscalPeriods, useCreateFiscalPeriod, useCloseFiscalPeriod, useLockFiscalPeriod } from '../hooks/useFiscalPeriods';
import { StatusBadge } from '../../../components/data-display/StatusBadge';
import { ConfirmDialog } from '../../../components/feedback/ConfirmDialog';
import { EntityPageLayout } from '../../../components/layout/EntityPageLayout';
import type { FiscalPeriodStatus, FiscalPeriodCreate } from '../../../types/firebase/fiscal_periods';
import { useToast } from '../../../components/feedback/toast/Toast';

const STATUS_LABELS: Record<FiscalPeriodStatus | 'all', string> = {
  all: 'جميع الحالات',
  open: 'مفتوحة',
  closed: 'مغلقة',
  locked: 'مقفلة',
};

const GRANULARITY_LABELS: Record<string, string> = {
  monthly: 'شهرية',
  quarterly: 'ربع سنوية',
  yearly: 'سنوية',
};

function formatDate(ts: { toDate(): Date } | undefined): string {
  if (!ts) return '-';
  try {
    return ts.toDate().toLocaleDateString('ar-SA');
  } catch {
    return '-';
  }
}

export default function FiscalPeriodsPage() {
  const [statusFilter, setStatusFilter] = useState<FiscalPeriodStatus | 'all'>('all');
  const [showCreate, setShowCreate] = useState(false);
  const [closeId, setCloseId] = useState<string | null>(null);
  const [lockId, setLockId] = useState<string | null>(null);

  const { data: periods, isLoading, error } = useFiscalPeriods();
  const createMutation = useCreateFiscalPeriod();
  const closeMutation = useCloseFiscalPeriod();
  const lockMutation = useLockFiscalPeriod();
  const { toast } = useToast();

  const filtered = periods?.filter(
    (p) => statusFilter === 'all' || p.status === statusFilter,
  );

  const loading = isLoading || createMutation.isPending || closeMutation.isPending || lockMutation.isPending;

  return (
    <EntityPageLayout
      title="الفترات المحاسبية"
      description="إدارة فترات القيود المحاسبية — الفتح والإغلاق والقفل"
      actions={
        <button
          onClick={() => setShowCreate(true)}
          className="inline-flex h-9 items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90"
        >
          إضافة فترة
        </button>
      }
    >
      {/* Status filter chips */}
      <div className="mb-4 flex flex-wrap gap-2">
        {(Object.keys(STATUS_LABELS) as Array<FiscalPeriodStatus | 'all'>).map((s) => (
          <button
            key={s}
            onClick={() => setStatusFilter(s)}
            className={`inline-flex items-center rounded-md px-3 py-1 text-xs font-medium transition-colors ${
              statusFilter === s
                ? 'bg-primary text-primary-foreground'
                : 'bg-secondary text-secondary-foreground hover:bg-secondary/80'
            }`}
          >
            {STATUS_LABELS[s]}
          </button>
        ))}
      </div>

      {/* Error */}
      {error && (
        <div className="mb-4 rounded-md bg-destructive/15 p-4 text-sm text-destructive">
          {(error as Error)?.message ?? 'فشل تحميل الفترات المحاسبية.'}
        </div>
      )}

      {/* Loading */}
      {isLoading && (
        <div className="flex items-center justify-center py-12">
          <div className="h-8 w-8 animate-spin rounded-full border-4 border-primary border-t-transparent" />
        </div>
      )}

      {/* Empty state */}
      {!isLoading && !error && filtered && filtered.length === 0 && (
        <div className="rounded-md bg-muted/50 p-8 text-center text-sm text-muted-foreground">
          لا توجد فترات محاسبية {statusFilter !== 'all' ? `بحالة "${STATUS_LABELS[statusFilter]}"` : ''}.
        </div>
      )}

      {/* Periods table */}
      {!isLoading && !error && filtered && filtered.length > 0 && (
        <div className="overflow-x-auto rounded-lg border">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b bg-muted/50">
                <th className="px-3 py-2 text-start text-xs font-medium text-muted-foreground">رقم الفترة</th>
                <th className="px-3 py-2 text-start text-xs font-medium text-muted-foreground">الاسم</th>
                <th className="px-3 py-2 text-start text-xs font-medium text-muted-foreground">النوع</th>
                <th className="px-3 py-2 text-start text-xs font-medium text-muted-foreground">من</th>
                <th className="px-3 py-2 text-start text-xs font-medium text-muted-foreground">إلي</th>
                <th className="px-3 py-2 text-start text-xs font-medium text-muted-foreground">الحالة</th>
                <th className="px-3 py-2 text-start text-xs font-medium text-muted-foreground">أغلقها</th>
                <th className="px-3 py-2 text-start text-xs font-medium text-muted-foreground">إجراءات</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((period) => (
                <tr key={period.id} className="border-b last:border-0 hover:bg-muted/30">
                  <td className="px-3 py-2 font-mono text-xs">{period.periodNumber}</td>
                  <td className="px-3 py-2 font-medium">{period.name}</td>
                  <td className="px-3 py-2 text-xs text-muted-foreground">
                    {GRANULARITY_LABELS[period.granularity] ?? period.granularity}
                  </td>
                  <td className="px-3 py-2 text-xs">{formatDate(period.startDate)}</td>
                  <td className="px-3 py-2 text-xs">{formatDate(period.endDate)}</td>
                  <td className="px-3 py-2">
                    <StatusBadge status={period.status} />
                  </td>
                  <td className="px-3 py-2 text-xs text-muted-foreground">
                    {period.closedBy ?? '-'}
                  </td>
                  <td className="px-3 py-2">
                    <div className="flex items-center gap-1">
                      {period.status === 'open' && (
                        <button
                          onClick={() => setCloseId(period.id)}
                          disabled={loading}
                          className="inline-flex h-7 items-center justify-center rounded-md px-2 text-xs font-medium text-orange-600 hover:bg-orange-50 disabled:opacity-50"
                        >
                          إغلاق
                        </button>
                      )}
                      {period.status === 'closed' && (
                        <button
                          onClick={() => setLockId(period.id)}
                          disabled={loading}
                          className="inline-flex h-7 items-center justify-center rounded-md px-2 text-xs font-medium text-red-600 hover:bg-red-50 disabled:opacity-50"
                        >
                          قفل
                        </button>
                      )}
                      {period.closingEntryId && (
                        <Link
                          to={`/accounting/journal-entries/${period.closingEntryId}`}
                          className="inline-flex h-7 items-center justify-center rounded-md px-2 text-xs font-medium text-primary hover:bg-primary/10"
                        >
                          قيد الإغلاق
                        </Link>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Summary cards */}
      {!isLoading && periods && periods.length > 0 && (
        <div className="mt-6 grid gap-4 sm:grid-cols-3">
          <div className="rounded-lg border bg-card p-4">
            <p className="text-xs text-muted-foreground">فترات مفتوحة</p>
            <p className="text-2xl font-bold text-emerald-600">
              {periods.filter((p) => p.status === 'open').length}
            </p>
          </div>
          <div className="rounded-lg border bg-card p-4">
            <p className="text-xs text-muted-foreground">فترات مغلقة</p>
            <p className="text-2xl font-bold text-amber-600">
              {periods.filter((p) => p.status === 'closed').length}
            </p>
          </div>
          <div className="rounded-lg border bg-card p-4">
            <p className="text-xs text-muted-foreground">فترات مقفلة</p>
            <p className="text-2xl font-bold text-red-600">
              {periods.filter((p) => p.status === 'locked').length}
            </p>
          </div>
        </div>
      )}

      {/* Create dialog */}
      {showCreate && (
        <CreatePeriodDialog
          open={showCreate}
          onClose={() => setShowCreate(false)}
          onSubmit={async (data) => {
            await createMutation.mutateAsync(data);
            setShowCreate(false);
          }}
          isLoading={createMutation.isPending}
          error={createMutation.error as Error | null}
        />
      )}

      {/* Close confirmation */}
      <ConfirmDialog
        open={!!closeId}
        onOpenChange={() => setCloseId(null)}
        title="إغلاق الفترة المحاسبية"
        description="سيتم إنشاء قيد إغلاق يحول صافي الدخل/الخسارة إلي الأرباح المحتجزة. لا يمكن التراجع عن هذا الإجراء."
        confirmLabel="إغلاق"
        variant="destructive"
        onConfirm={async () => {
          if (!closeId) return;
          try {
            await closeMutation.mutateAsync(closeId);
            setCloseId(null);
          } catch (e) {
            toast({ type: 'error', title: 'خطأ', description: e instanceof Error ? e.message : 'فشل إغلاق الفترة.' });
          }
        }}
        isLoading={closeMutation.isPending}
      />

      {/* Lock confirmation */}
      <ConfirmDialog
        open={!!lockId}
        onOpenChange={() => setLockId(null)}
        title="قفل الفترة المحاسبية"
        description="سيتم قفل الفترة نهائياً. لا يمكن فتحها أو إضافة قيود إليها بعد ذلك."
        confirmLabel="قفل"
        variant="destructive"
        onConfirm={async () => {
          if (!lockId) return;
          try {
            await lockMutation.mutateAsync(lockId);
            setLockId(null);
          } catch (e) {
            toast({ type: 'error', title: 'خطأ', description: e instanceof Error ? e.message : 'فشل قفل الفترة.' });
          }
        }}
        isLoading={lockMutation.isPending}
      />
    </EntityPageLayout>
  );
}

// ── Create Period Dialog ──────────────────────────────────────

function CreatePeriodDialog({
  open,
  onClose,
  onSubmit,
  isLoading,
  error,
}: {
  open: boolean;
  onClose: () => void;
  onSubmit: (data: FiscalPeriodCreate) => Promise<void>;
  isLoading: boolean;
  error: Error | null;
}) {
  const [name, setName] = useState('');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [granularity, setGranularity] = useState<'monthly' | 'quarterly' | 'yearly'>('monthly');

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name || !startDate || !endDate) return;
    await onSubmit({
      name,
      startDate: new Date(startDate),
      endDate: new Date(endDate),
      granularity,
    });
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center">
      <div className="fixed inset-0 bg-black/60 backdrop-blur-sm" onClick={onClose} />
      <div className="relative z-50 w-full max-w-md rounded-lg border bg-card p-6 shadow-xl">
        <h2 className="text-lg font-semibold mb-4">إضافة فترة محاسبية جديدة</h2>

        {error && (
          <div className="mb-4 rounded-md bg-destructive/15 p-3 text-sm text-destructive">
            {error.message}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="text-sm font-medium">اسم الفترة</label>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="مثال: يناير 2026"
              className="mt-1 w-full rounded-md border bg-background px-3 py-2 text-sm"
              required
            />
          </div>

          <div>
            <label className="text-sm font-medium">الدقة</label>
            <select
              value={granularity}
              onChange={(e) => setGranularity(e.target.value as 'monthly' | 'quarterly' | 'yearly')}
              className="mt-1 w-full rounded-md border bg-background px-3 py-2 text-sm"
            >
              <option value="monthly">شهرية</option>
              <option value="quarterly">ربع سنوية</option>
              <option value="yearly">سنوية</option>
            </select>
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="text-sm font-medium">تاريخ البداية</label>
              <input
                type="date"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                className="mt-1 w-full rounded-md border bg-background px-3 py-2 text-sm"
                required
              />
            </div>
            <div>
              <label className="text-sm font-medium">تاريخ النهاية</label>
              <input
                type="date"
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
                className="mt-1 w-full rounded-md border bg-background px-3 py-2 text-sm"
                required
              />
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-md border bg-card px-4 py-2 text-sm font-medium hover:bg-accent"
            >
              إلغاء
            </button>
            <button
              type="submit"
              disabled={isLoading || !name || !startDate || !endDate}
              className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
            >
              {isLoading ? 'جاري الإنشاء...' : 'إنشاء'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
