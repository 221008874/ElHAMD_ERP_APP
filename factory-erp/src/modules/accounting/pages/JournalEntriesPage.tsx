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
import { toUserMessage } from '../../../lib/errorMessages';

const SOURCE_MODULE_LABELS: Record<JournalSourceModule | 'all', string> = {
  all: 'جميع المصادر',
  procurement: 'مشتريات',
  sales: 'مبيعات',
  inventory: 'مخزون',
  production: 'إنتاج',
  assets: 'أصول',
  hr: 'موارد بشرية',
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
      toast({ type: 'error', title: 'خطأ', description: toUserMessage(e, { fallback: 'فشل ترحيل القيد' }) });
    }
  };

  const handleConfirmReverse = async () => {
    if (!reverseId) return;
    try {
      await reverseMutation.mutateAsync({ id: reverseId, reversalDate: new Date(reverseDate) });
      toast({ type: 'success', title: 'تم العكس', description: 'تم إنشاء القيد العكسي.' });
      setReverseId(null);
    } catch (e: unknown) {
      toast({ type: 'error', title: 'خطأ', description: toUserMessage(e, { fallback: 'فشل عكس القيد' }) });
    }
  };

  const reverseEntry = reverseId ? filteredEntries.find((e) => e.id === reverseId) : undefined;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">قيود اليومية</h1>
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
          {toUserMessage(error, { fallback: 'فشل تحميل القيود.' })}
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
                /* B27. This row is ~800px of content (entry number + date +
                   source module + source type + description + badge + amount +
                   chevron) in a card that is 272px wide at 320px. With
                   `flex-row justify-between` and no wrap, the LAST group was
                   pushed off the card — which is where the AMOUNT lives, the one
                   figure that cannot be lost. It now stacks below `sm` so the
                   amount stays on the first line at every width, and each group
                   is allowed to wrap inside itself. */
                className="flex w-full cursor-pointer flex-col items-start gap-2 p-4 text-start transition-colors hover:bg-muted/30 sm:flex-row sm:items-center sm:justify-between sm:gap-4"
              >
                  <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1">
                    <span
                      role="button"
                      tabIndex={0}
                      onClick={(e) => { e.stopPropagation(); navigate(`/accounting/journal-entries/${entry.id}`); }}
                      className="w-24 shrink-0 cursor-pointer text-start font-mono text-xs text-primary hover:underline"
                    >
                      <bdi dir="ltr">{entry.entryNumber}</bdi>
                    </span>
                    <span className="whitespace-nowrap text-sm">{formatDate(entry.entryDate)}</span>
                    {/* Secondary provenance — hidden on phones, where it used to
                        be part of the overflow that pushed the amount away. */}
                    <span className="hidden text-xs text-muted-foreground sm:inline">{SOURCE_MODULE_LABELS[entry.sourceModule as JournalSourceModule] ?? entry.sourceModule}</span>
                    <span className="hidden text-xs text-muted-foreground sm:inline">{sourceDocumentTypeLabel(entry.sourceDocumentType)}</span>
                  </div>
                  <div className="flex w-full min-w-0 flex-wrap items-center gap-x-4 gap-y-1 sm:w-auto sm:justify-end">
                    <span className="min-w-0 flex-1 truncate text-sm sm:flex-none" title={entry.description}>{entry.description}</span>
                    <StatusBadge status={entry.status} />
                    <span className="shrink-0 whitespace-nowrap font-mono text-sm tabular-nums">{formatMoney(entry.totalDebit)}</span>
                    <svg
                      className={`h-4 w-4 shrink-0 text-muted-foreground transition-transform ${expandedId === entry.id ? 'rotate-180' : ''}`}
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      aria-hidden="true"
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
                    </div>
                  )}
                  {/* Source document link */}
                  {(() => {
                    const sourceLink = resolveSourceDocument(entry.sourceModule, entry.sourceDocumentType, entry.sourceDocumentId);
                    return sourceLink ? (
                      <div className="mb-3 pt-3">
                        <button
                          onClick={() => navigate(sourceLink.route)}
                          className="inline-flex flex-wrap items-center gap-1 text-sm font-medium text-primary hover:underline"
                        >
                          <span>{sourceLink.label}</span>
                          {/* C12: a bare `←` glyph reads as "back" and in RTL it
                              points FORWARD. An SVG chevron with
                              `rtl:scale-x-[-1]` is the pattern already used by
                              PaginationControls, and unlike a text glyph it is
                              not reordered by the surrounding bidi run. */}
                          <svg
                            xmlns="http://www.w3.org/2000/svg"
                            width="16"
                            height="16"
                            viewBox="0 0 24 24"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="2"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            aria-hidden="true"
                            className="inline-block rtl:scale-x-[-1]"
                          >
                            <path d="M5 12h14" />
                            <path d="m12 5 7 7-7 7" />
                          </svg>
                          <span>عرض المستند</span>
                        </button>
                      </div>
                    ) : null;
                  })()}
                  {/* B42: this table had NO horizontal scroller at all (unlike
                      every other journal-lines table, which sits inside
                      `overflow-x-auto`), so the whole PAGE scrolled sideways to
                      show the description column. */}
                  <div className="overflow-x-auto">
                  <table className="w-full min-w-[560px] text-sm">
                    <thead>
                      <tr className="border-b text-xs text-muted-foreground">
                        <th className="px-3 py-2 text-start font-medium">الحساب</th>
                        <th className="px-3 py-2 text-start font-medium">الكود</th>
                        {/* E8: this was the ONLY page that start-aligned
                            debit/credit, so the same two figures sat at
                            opposite edges here and at the end edge in every
                            other financial table in the module. */}
                        <th className="px-3 py-2 text-end font-medium">مدين</th>
                        <th className="px-3 py-2 text-end font-medium">دائن</th>
                        <th className="px-3 py-2 text-start font-medium">الوصف</th>
                      </tr>
                    </thead>
                    <tbody>
                      {entry.lines.map((line: JournalLine) => (
                        <tr key={line.id} className="border-b last:border-0">
                          <td className="px-3 py-2">{line.accountName}</td>
                          <td className="px-3 py-2 font-mono text-xs"><bdi dir="ltr">{line.accountCode}</bdi></td>
                          <td className="px-3 py-2 text-end font-mono text-xs tabular-nums whitespace-nowrap">{line.debit > 0 ? formatMoney(line.debit) : ''}</td>
                          <td className="px-3 py-2 text-end font-mono text-xs tabular-nums whitespace-nowrap">{line.credit > 0 ? formatMoney(line.credit) : ''}</td>
                          <td className="max-w-[220px] truncate px-3 py-2 text-xs text-muted-foreground" title={line.description ?? ''}>{line.description ?? ''}</td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot>
                      <tr className="border-t font-medium">
                        <td colSpan={2} className="px-3 py-2 text-start">المجموع</td>
                        <td className="px-3 py-2 text-end font-mono text-xs tabular-nums whitespace-nowrap">{formatMoney(entry.totalDebit)}</td>
                        <td className="px-3 py-2 text-end font-mono text-xs tabular-nums whitespace-nowrap">{formatMoney(entry.totalCredit)}</td>
                        <td />
                      </tr>
                    </tfoot>
                  </table>
                  </div>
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
