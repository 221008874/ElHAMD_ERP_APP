import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuthStore } from '../../../stores/authStore';
import { useJournalEntries, usePostJournalEntry, useReverseJournalEntry } from '../hooks/useJournalEntries';
import { StatusBadge } from '../../../components/data-display/StatusBadge';
import { ConfirmDialog } from '../../../components/feedback/ConfirmDialog';
import { TextField } from '../../../components/forms/TextField';
import { useToast } from '../../../components/feedback/toast/Toast';
import { resolveSourceDocument, sourceDocumentTypeLabel } from '../../../lib/sourceDocumentResolver';
import { PaginationControls } from '../../../components/data-table/PaginationControls';
import type { JournalEntry, JournalLine, JournalSourceModule } from '../../../types/firebase/journal_entries';

const SOURCE_MODULE_LABELS: Record<JournalSourceModule | 'all', string> = {
  all: 'جميع المصادر',
  procurement: 'مشتريات',
  sales: 'مبيعات',
  inventory: 'مخزون',
  production: 'إنتاج',
  assets: 'أصول',
  manual: 'يدوي',
};

const STATUS_LABELS: Record<string, string> = {
  draft: 'مسودة',
  posted: 'مرحل',
  reversed: 'معكوس',
};

function formatDate(ts: { toDate(): Date } | undefined): string {
  if (!ts) return '-';
  try {
    return ts.toDate().toLocaleDateString('ar-EG');
  } catch {
    return '-';
  }
}

function formatMoney(amount: number): string {
  return amount.toLocaleString('ar-EG', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export default function JournalEntriesPage() {
  const navigate = useNavigate();
  const { hasPermission } = useAuthStore();
  const canPost = hasPermission('accounting:write') && hasPermission('accounting:post');
  const { toast } = useToast();
  const [statusFilter, setStatusFilter] = useState<'draft' | 'posted' | 'reversed' | ''>('posted');
  const [sourceFilter, setSourceFilter] = useState<JournalSourceModule | ''>('');
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [reverseId, setReverseId] = useState<string | null>(null);
  const [reverseDate, setReverseDate] = useState<string>(() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  });
  const postMutation = usePostJournalEntry();
  const reverseMutation = useReverseJournalEntry();

  const { data: entries, isLoading, error } = useJournalEntries({
    status: statusFilter || undefined,
    sourceModule: sourceFilter || undefined,
    cursor: undefined,
    pageSize: 20,
  });

  const filteredEntries = useMemo(() => {
    if (!entries) return [];
    if (!sourceFilter) return entries;
    return entries.filter((e) => e.sourceModule === sourceFilter);
  }, [entries, sourceFilter]);

  const handlePost = async (id: string) => {
    try {
      await postMutation.mutateAsync(id);
      toast({ type: 'success', title: 'تم الترحيل', description: 'تم ترحيل القيد.' });
    } catch (e: unknown) {
      toast({ type: 'error', title: 'خطأ', description: e instanceof Error ? e.message : 'فشل ترحيل القيد' });
    }
  };

  const handleConfirmReverse = async () => {
    if (!reverseId) return;
    try {
      await reverseMutation.mutateAsync({ id: reverseId, reversalDate: new Date(reverseDate) });
      toast({ type: 'success', title: 'تم العكس', description: 'تم إنشاء القيد العكسي.' });
      setReverseId(null);
    } catch (e: unknown) {
      toast({ type: 'error', title: 'خطأ', description: e instanceof Error ? e.message : 'فشل عكس القيد' });
    }
  };

  const reverseEntry = reverseId ? filteredEntries.find((e) => e.id === reverseId) : undefined;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">قيود اليومية</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          تصفح القيود المحاسبية المرحلَّة والمسودات — بالوحدة المصدرة أو الحالة
        </p>
      </div>

      <div className="flex flex-wrap gap-2">
        {(['', 'posted', 'draft', 'reversed'] as const).map((s) => (
          <button
            key={s}
            onClick={() => setStatusFilter(s)}
            className={`inline-flex items-center rounded-md px-3 py-1 text-xs font-medium transition-colors ${
              statusFilter === s
                ? 'bg-primary text-primary-foreground'
                : 'bg-secondary text-secondary-foreground hover:bg-secondary/80'
            }`}
          >
            {s === '' ? 'الكل' : STATUS_LABELS[s] ?? s}
          </button>
        ))}
      </div>

      <div className="flex flex-wrap gap-2">
        {(Object.keys(SOURCE_MODULE_LABELS) as Array<JournalSourceModule | 'all'>).map((s) => (
          <button
            key={s}
            onClick={() => setSourceFilter(s === 'all' ? '' : s)}
            className={`inline-flex items-center rounded-md px-3 py-1 text-xs font-medium transition-colors ${
              (s === 'all' && !sourceFilter) || sourceFilter === s
                ? 'bg-primary text-primary-foreground'
                : 'bg-secondary text-secondary-foreground hover:bg-secondary/80'
            }`}
          >
            {SOURCE_MODULE_LABELS[s]}
          </button>
        ))}
      </div>

      {isLoading && (
        <div className="flex items-center justify-center py-12">
          <div className="h-8 w-8 animate-spin rounded-full border-4 border-primary border-t-transparent" />
        </div>
      )}

      {error && (
        <div className="rounded-md bg-destructive/15 p-4 text-sm text-destructive">
          {(error as Error)?.message ?? 'فشل تحميل القيود.'}
        </div>
      )}

      {!isLoading && !error && filteredEntries.length === 0 && (
        <div className="rounded-md bg-muted/50 p-8 text-center text-sm text-muted-foreground">
          لا توجد قيود تطابق المرشحات.
        </div>
      )}

      {!isLoading && !error && filteredEntries.length > 0 && (
        <div className="space-y-2">
          {filteredEntries.map((entry: JournalEntry) => (
            <div key={entry.id} className="rounded-lg border bg-card">
              <div
                role="button"
                tabIndex={0}
                onClick={() => setExpandedId(expandedId === entry.id ? null : entry.id)}
                onKeyDown={(e: React.KeyboardEvent) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setExpandedId(expandedId === entry.id ? null : entry.id); } }}
                className="flex w-full cursor-pointer items-center justify-between p-4 text-right hover:bg-muted/30 transition-colors"
              >
                <div className="flex items-center gap-4">
                  <span
                    role="button"
                    tabIndex={0}
                    onClick={(e) => { e.stopPropagation(); navigate(`/accounting/journal-entries/${entry.id}`); }}
                    className="font-mono text-xs text-primary hover:underline w-24 text-right cursor-pointer"
                  >
                    {entry.entryNumber}
                  </span>
                  <span className="text-sm">{formatDate(entry.entryDate)}</span>
                  <span className="text-xs text-muted-foreground">{SOURCE_MODULE_LABELS[entry.sourceModule as JournalSourceModule] ?? entry.sourceModule}</span>
                  <span className="text-xs text-muted-foreground">{sourceDocumentTypeLabel(entry.sourceDocumentType)}</span>
                </div>
                <div className="flex items-center gap-4">
                  <span className="text-sm font-medium">{entry.description}</span>
                  <StatusBadge status={entry.status} />
                  <span className="text-sm font-mono">{formatMoney(entry.totalDebit)}</span>
                  <svg
                    className={`h-4 w-4 text-muted-foreground transition-transform ${expandedId === entry.id ? 'rotate-180' : ''}`}
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M19 9l-7 7-7-7" />
                  </svg>
                </div>
              </div>

              {expandedId === entry.id && (
                <div className="border-t px-4 pb-4">
                  {canPost && (entry.status === 'draft' || entry.status === 'posted') && (
                    <div className="flex items-center gap-2 pt-3">
                      {entry.status === 'draft' && (
                        <button
                          onClick={(e) => { e.stopPropagation(); handlePost(entry.id); }}
                          disabled={postMutation.isPending}
                          className="inline-flex h-8 items-center justify-center rounded-md px-3 text-xs font-medium text-green-600 hover:bg-green-50 disabled:opacity-50"
                        >
                          ترحيل
                        </button>
                      )}
                      {entry.status === 'posted' && (
                        <button
                          onClick={(e) => { e.stopPropagation(); setReverseId(entry.id); }}
                          className="inline-flex h-8 items-center justify-center rounded-md px-3 text-xs font-medium text-orange-600 hover:bg-orange-50"
                        >
                          عكس
                        </button>
                      )}
                      {entry.status === 'posted' && (
                        <button
                          onClick={(e) => { e.stopPropagation(); setReverseId(entry.id); }}
                          className="inline-flex h-8 items-center justify-center rounded-md px-3 text-xs font-medium text-orange-600 hover:bg-orange-50"
                        >
                          إلغاء
                        </button>
                      )}
                    </div>
                  )}
                  {/* Source document link */}
                  {(() => {
                    const sourceLink = resolveSourceDocument(entry.sourceModule, entry.sourceDocumentType, entry.sourceDocumentId);
                    return sourceLink ? (
                      <div className="mb-3 pt-3">
                        <button
                          onClick={() => navigate(sourceLink.route)}
                          className="text-sm font-medium text-primary hover:underline"
                        >
                          {sourceLink.label} ← عرض المستند
                        </button>
                      </div>
                    ) : null;
                  })()}
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="text-xs text-muted-foreground border-b">
                        <th className="py-2 text-right font-medium">الحساب</th>
                        <th className="py-2 text-right font-medium">الكود</th>
                        <th className="py-2 text-right font-medium">مدين</th>
                        <th className="py-2 text-right font-medium">دائن</th>
                        <th className="py-2 text-right font-medium">الوصف</th>
                      </tr>
                    </thead>
                    <tbody>
                      {entry.lines.map((line: JournalLine) => (
                        <tr key={line.id} className="border-b last:border-0">
                          <td className="py-2">{line.accountName}</td>
                          <td className="py-2 font-mono text-xs">{line.accountCode}</td>
                          <td className="py-2 font-mono text-xs">
                            {line.debit > 0 ? formatMoney(line.debit) : ''}
                          </td>
                          <td className="py-2 font-mono text-xs">
                            {line.credit > 0 ? formatMoney(line.credit) : ''}
                          </td>
                          <td className="py-2 text-xs text-muted-foreground">{line.description ?? ''}</td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot>
                      <tr className="font-medium border-t">
                        <td colSpan={2} className="py-2 text-right">المجموع</td>
                        <td className="py-2 font-mono text-xs">{formatMoney(entry.totalDebit)}</td>
                        <td className="py-2 font-mono text-xs">{formatMoney(entry.totalCredit)}</td>
                        <td></td>
                      </tr>
                    </tfoot>
                  </table>
                </div>
              )}
            </div>
          ))}
          <PaginationControls
            pageIndex={0}
            pageCount={-1}
            totalItems={-1}
            pageSize={20}
            onPageChange={() => {}}
            onPageSizeChange={() => {}}
          />
        </div>
      )}

      <ConfirmDialog
        open={!!reverseId}
        onOpenChange={() => setReverseId(null)}
        title="عكس القيد"
        description={reverseEntry ? `سيتم عكس القيد ${reverseEntry.entryNumber} بمبلغ ${formatMoney(reverseEntry.totalDebit)} (${reverseEntry.description}). سيُنشأ قيد عكسي بنفس البنود والمبلغ ولا يمكن التراجع.` : 'سيُنشأ قيد عكسي بنفس البنود والمبلغ ولا يمكن التراجع.'}
        confirmLabel="عكس"
        variant="destructive"
        onConfirm={handleConfirmReverse}
        isLoading={reverseMutation.isPending}
      >
        <div className="space-y-2">
          <TextField label="تاريخ العكس" type="date" value={reverseDate} onChange={(e) => setReverseDate(e.target.value)} />
        </div>
      </ConfirmDialog>
    </div>
  );
}
