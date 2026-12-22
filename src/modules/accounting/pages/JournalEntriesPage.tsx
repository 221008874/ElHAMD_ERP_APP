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

/**
 * Warm palette per posting status. Applied as a `className` override on
 * `StatusBadge`, which keeps the canonical Arabic label (and its unlabelled
 * fallback) as the only thing that carries the status meaning - the colours are
 * decoration on top of the text, never a replacement for it.
 */
const STATUS_PILL_CLASSES: Record<string, string> = {
  posted:
    'bg-light-success-container text-light-on-success-container dark:bg-dark-success-container dark:text-dark-on-success-container',
  draft:
    'bg-light-warning-container text-light-on-warning-container dark:bg-dark-warning-container dark:text-dark-on-warning-container',
  reversed:
    'bg-light-surface-container-high text-light-on-surface-variant dark:bg-dark-surface-container-high dark:text-dark-on-surface-variant',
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

const iconProps = {
  xmlns: 'http://www.w3.org/2000/svg',
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 2,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
  'aria-hidden': true,
} as const;

function ChevronDownIcon({ className = '' }: { className?: string }) {
  return (
    <svg {...iconProps} className={className}>
      <path d="m6 9 6 6 6-6" />
    </svg>
  );
}

function ArrowIcon({ className = '' }: { className?: string }) {
  return (
    <svg {...iconProps} className={className}>
      <path d="M5 12h14" />
      <path d="m12 5 7 7-7 7" />
    </svg>
  );
}

function CheckCircleIcon({ className = '' }: { className?: string }) {
  return (
    <svg {...iconProps} className={className}>
      <circle cx="12" cy="12" r="9" />
      <path d="m8.5 12.5 2.5 2.5 4.5-5" />
    </svg>
  );
}

function ReverseIcon({ className = '' }: { className?: string }) {
  return (
    <svg {...iconProps} className={className}>
      <path d="M3 12a9 9 0 1 0 3-6.7" />
      <path d="M3 4v5h5" />
    </svg>
  );
}

function ScaleIcon({ className = '' }: { className?: string }) {
  return (
    <svg {...iconProps} className={className}>
      <path d="M12 3v18" />
      <path d="M5 7h14" />
      <path d="M5 7 2 14h6L5 7Z" />
      <path d="M19 7l-3 7h6l-3-7Z" />
    </svg>
  );
}

function AlertIcon({ className = '' }: { className?: string }) {
  return (
    <svg {...iconProps} className={className}>
      <path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0Z" />
      <path d="M12 9v4" />
      <path d="M12 17h.01" />
    </svg>
  );
}

function InboxIcon({ className = '' }: { className?: string }) {
  return (
    <svg {...iconProps} className={className}>
      <path d="M22 12h-6l-2 3h-4l-2-3H2" />
      <path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z" />
    </svg>
  );
}

const chipBase =
  'inline-flex min-h-[36px] items-center gap-gutter-xs rounded-full border px-gutter-md font-warm-label text-warm-label-md transition-colors duration-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:focus-visible:ring-dark-primary';
const chipActive =
  'border-light-primary bg-light-primary text-light-on-primary dark:border-dark-primary dark:bg-dark-primary dark:text-dark-on-primary';
const chipIdle =
  'border-light-outline-variant bg-light-surface-container-lowest text-light-on-surface-variant hover:bg-light-surface-container dark:border-dark-outline-variant dark:bg-dark-surface-container-lowest dark:text-dark-on-surface-variant dark:hover:bg-dark-surface-container';

export default function JournalEntriesPage() {
  const navigate = useNavigate();
  const { hasPermission } = useAuthStore();
  const canPost = hasPermission('accounting:write') && hasPermission('accounting:post');
  const { toast } = useToast();
  const [statusFilter, setStatusFilter] = useState<'draft' | 'posted' | 'reversed' | ''>('posted');
  const [sourceFilter, setSourceFilter] = useState<JournalSourceModule | ''>('');
  // Cursor pagination for the posted branch. `getPostedEntries` returns one
  // page + nextCursor, so the pager has to drive the query: it previously
  // rendered with pageCount=-1 and no-op handlers, which made every entry past
  // the first page unreachable.
  const [pageIndex, setPageIndex] = useState(0);
  const [pageSize, setPageSize] = useState(20);
  const [cursor, setCursor] = useState<unknown>(undefined);
  const [cursorStack, setCursorStack] = useState<unknown[]>([]);
  const resetPaging = () => {
    setPageIndex(0);
    setCursor(undefined);
    setCursorStack([]);
  };
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [reverseId, setReverseId] = useState<string | null>(null);
  const [reverseDate, setReverseDate] = useState<string>(() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  });
  const postMutation = usePostJournalEntry();
  const reverseMutation = useReverseJournalEntry();

  const { data: entriesPage, isLoading, error } = useJournalEntries({
    status: statusFilter || undefined,
    sourceModule: sourceFilter || undefined,
    cursor,
    pageSize,
  });
  const entries = entriesPage?.data;
  const hasMore = entriesPage?.hasMore ?? false;

  const filteredEntries = useMemo(() => {
    if (!entries) return [];
    // In the paginated posted branch the query already applies the status
    // constraint; in the full-read branches (a source filter, or a non-posted
    // status) the page owns both filters. Applying them uniformly keeps the two
    // modes identical and never hides a match on a later page.
    return entries.filter(
      (e) =>
        (!statusFilter || e.status === statusFilter) &&
        (!sourceFilter || e.sourceModule === sourceFilter),
    );
  }, [entries, statusFilter, sourceFilter]);

  const handlePageChange = (next: number) => {
    if (next === pageIndex) return;
    if (next > pageIndex) {
      if (!hasMore) return;
      setCursorStack((stack) => [...stack, cursor]);
      setCursor(entriesPage?.nextCursor);
    } else {
      const stack = [...cursorStack];
      const previous = stack.pop();
      setCursorStack(stack);
      setCursor(previous);
    }
    setPageIndex(next);
  };
  const handlePageSizeChange = (size: number) => {
    setPageSize(size);
    resetPaging();
  };

  /**
   * Double-entry check over the entries actually on screen. It is the same
   * invariant the ledger enforces on posting (sum debit === sum credit), so a
   * non-zero difference here means the listing is being read mid-write or a
   * filter is mixing entries from different sources - worth surfacing, not
   * silently hiding.
   */
  const totals = useMemo(() => {
    const debit = filteredEntries.reduce((sum, e) => sum + (e.totalDebit ?? 0), 0);
    const credit = filteredEntries.reduce((sum, e) => sum + (e.totalCredit ?? 0), 0);
    return { debit, credit, diff: debit - credit };
  }, [filteredEntries]);
  const isBalanced = Math.abs(totals.diff) < 0.005;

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
      await reverseMutation.mutateAsync({ id: reverseId, reversalDate: new Date(`${reverseDate}T00:00:00`) });
      toast({ type: 'success', title: 'تم العكس', description: 'تم إنشاء القيد العكسي.' });
      setReverseId(null);
    } catch (e: unknown) {
      toast({ type: 'error', title: 'خطأ', description: toUserMessage(e, { fallback: 'فشل عكس القيد' }) });
    }
  };

  const reverseEntry = reverseId ? filteredEntries.find((e) => e.id === reverseId) : undefined;

  return (
    <div className="stitch-warm flex flex-col gap-gutter-xl bg-light-surface font-warm-body text-light-on-surface dark:bg-dark-surface dark:text-dark-on-surface">
      {/* Page header */}
      <header className="flex flex-wrap items-end justify-between gap-gutter-md">
        <div className="min-w-0">
          <h1 className="font-warm-headline text-warm-headline-lg text-light-on-surface dark:text-dark-on-surface">
            دفتر الأستاذ العام والقيود المزدوجة
          </h1>
          <p className="mt-gutter-xs font-warm-body text-warm-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
            مراجعة القيود اليومية، فواتير الموردين والعملاء، ومطابقة مراكز التكلفة الصناعية.
          </p>
        </div>
      </header>

      {/* Double-entry summary strip */}
      <section
        aria-label="ملخص القيود المعروضة"
        className="grid grid-cols-1 gap-gutter-md sm:grid-cols-3"
      >
        <div className="rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest p-gutter-lg dark:border-dark-outline-variant dark:bg-dark-surface-container-low">
          <div className="font-warm-label text-warm-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
            إجمالي المدين (المعروض)
          </div>
          <div
            className="mt-gutter-xs font-warm-mono text-warm-headline-md tabular-nums text-light-on-surface dark:text-dark-on-surface"
            dir="ltr"
          >
            {formatMoney(totals.debit)}
          </div>
        </div>
        <div className="rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest p-gutter-lg dark:border-dark-outline-variant dark:bg-dark-surface-container-low">
          <div className="font-warm-label text-warm-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
            إجمالي الدائن (المعروض)
          </div>
          <div
            className="mt-gutter-xs font-warm-mono text-warm-headline-md tabular-nums text-light-on-surface dark:text-dark-on-surface"
            dir="ltr"
          >
            {formatMoney(totals.credit)}
          </div>
        </div>
        <div className="rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest p-gutter-lg dark:border-dark-outline-variant dark:bg-dark-surface-container-low">
          <div className="font-warm-label text-warm-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
            حالة التوازن المحاسبي
          </div>
          <div className="mt-gutter-xs">
            <span
              className={`inline-flex items-center gap-1 rounded-full px-gutter-sm py-1 font-warm-label text-warm-label-sm ${
                isBalanced
                  ? 'bg-light-success-container text-light-on-success-container dark:bg-dark-success-container dark:text-dark-on-success-container'
                  : 'bg-light-warning-container text-light-on-warning-container dark:bg-dark-warning-container dark:text-dark-on-warning-container'
              }`}
            >
              {isBalanced ? <ScaleIcon className="h-4 w-4" /> : <AlertIcon className="h-4 w-4" />}
              {isBalanced ? 'متوازن' : 'غير متوازن'}
              <span className="font-warm-mono tabular-nums" dir="ltr">
                ({formatMoney(totals.diff)})
              </span>
            </span>
          </div>
        </div>
      </section>

      {/* Filters */}
      <section
        aria-label="مرشحات القيود"
        className="flex flex-col gap-gutter-md rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest p-gutter-lg dark:border-dark-outline-variant dark:bg-dark-surface-container-low"
      >
        <div className="flex flex-wrap items-center gap-gutter-sm">
          <span className="font-warm-label text-warm-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
            الحالة
          </span>
          {(['', 'posted', 'draft', 'reversed'] as const).map((s) => {
            const selected = statusFilter === s;
            return (
              <button
                key={s}
                type="button"
                onClick={() => { setStatusFilter(s); resetPaging(); }}
                aria-pressed={selected}
                className={`${chipBase} ${selected ? chipActive : chipIdle}`}
              >
                {s === '' ? 'الكل' : STATUS_LABELS[s] ?? s}
              </button>
            );
          })}
        </div>
        <div className="flex flex-wrap items-center gap-gutter-sm">
          <span className="font-warm-label text-warm-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
            المصدر
          </span>
          {(Object.keys(SOURCE_MODULE_LABELS) as Array<JournalSourceModule | 'all'>).map((s) => {
            const selected = (s === 'all' && !sourceFilter) || sourceFilter === s;
            return (
              <button
                key={s}
                type="button"
                onClick={() => { setSourceFilter(s === 'all' ? '' : s); resetPaging(); }}
                aria-pressed={selected}
                className={`${chipBase} ${selected ? chipActive : chipIdle}`}
              >
                {SOURCE_MODULE_LABELS[s]}
              </button>
            );
          })}
        </div>
      </section>

      {isLoading && (
        <div className="flex items-center justify-center py-section">
          <div
            role="status"
            aria-label="جارٍ تحميل القيود"
            className="h-8 w-8 animate-spin rounded-full border-4 border-light-primary border-t-transparent dark:border-dark-primary"
          />
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="flex items-start gap-gutter-sm rounded-warm-md border border-light-error/40 bg-light-error-container p-gutter-lg font-warm-body text-warm-body-md text-light-on-error-container dark:border-dark-error/40 dark:bg-dark-error-container dark:text-dark-on-error-container"
        >
          <AlertIcon className="mt-0.5 h-5 w-5 shrink-0" />
          <span>{toUserMessage(error, { fallback: 'فشل تحميل القيود.' })}</span>
        </div>
      )}

      {!isLoading && !error && filteredEntries.length === 0 && (
        <div className="flex flex-col items-center gap-gutter-sm rounded-warm-md border border-dashed border-light-outline-variant bg-light-surface-container-lowest p-section text-center dark:border-dark-outline-variant dark:bg-dark-surface-container-low">
          <span className="flex h-11 w-11 items-center justify-center rounded-warm bg-light-surface-container-high text-light-on-surface-variant dark:bg-dark-surface-container-high dark:text-dark-on-surface-variant">
            <InboxIcon className="h-5 w-5" />
          </span>
          <p className="font-warm-body text-warm-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
            لا توجد قيود تطابق المرشحات.
          </p>
        </div>
      )}

      {!isLoading && !error && filteredEntries.length > 0 && (
        <div className="flex flex-col gap-gutter-sm">
          {filteredEntries.map((entry: JournalEntry) => {
            const expanded = expandedId === entry.id;
            return (
              <article
                key={entry.id}
                className="overflow-hidden rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest dark:border-dark-outline-variant dark:bg-dark-surface-container-lowest"
              >
                <div
                  role="button"
                  tabIndex={0}
                  aria-expanded={expanded}
                  onClick={() => setExpandedId(expanded ? null : entry.id)}
                  onKeyDown={(e: React.KeyboardEvent) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setExpandedId(expanded ? null : entry.id); } }}
                  /* B27. This row is ~800px of content (entry number + date +
                     source module + source type + description + badge + amount +
                     chevron) in a card that is 272px wide at 320px. With
                     `flex-row justify-between` and no wrap, the LAST group was
                     pushed off the card — which is where the AMOUNT lives, the one
                     figure that cannot be lost. It now stacks below `sm` so the
                     amount stays on the first line at every width, and each group
                     is allowed to wrap inside itself. */
                  className="flex w-full cursor-pointer flex-col items-start gap-2 p-gutter-lg text-start transition-colors duration-100 hover:bg-light-surface-container-low focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-light-primary sm:flex-row sm:items-center sm:justify-between sm:gap-4 dark:hover:bg-dark-surface-container-low dark:focus-visible:ring-dark-primary"
                >
                  <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1">
                    <span
                      role="button"
                      tabIndex={0}
                      onClick={(e) => { e.stopPropagation(); navigate(`/accounting/journal-entries/${entry.id}`); }}
                      className="w-24 shrink-0 cursor-pointer text-start font-warm-mono text-warm-mono-md text-light-primary hover:underline dark:text-dark-primary"
                    >
                      <bdi dir="ltr">{entry.entryNumber}</bdi>
                    </span>
                    <span className="whitespace-nowrap font-warm-mono text-warm-mono-sm tabular-nums text-light-on-surface-variant dark:text-dark-on-surface-variant">
                      {formatDate(entry.entryDate)}
                    </span>
                    {/* Secondary provenance — hidden on phones, where it used to
                        be part of the overflow that pushed the amount away. */}
                    <span className="hidden font-warm-body text-warm-body-sm text-light-on-surface-variant sm:inline dark:text-dark-on-surface-variant">
                      {SOURCE_MODULE_LABELS[entry.sourceModule as JournalSourceModule] ?? entry.sourceModule}
                    </span>
                    <span className="hidden font-warm-body text-warm-body-sm text-light-on-surface-variant sm:inline dark:text-dark-on-surface-variant">
                      {sourceDocumentTypeLabel(entry.sourceDocumentType)}
                    </span>
                  </div>
                  <div className="flex w-full min-w-0 flex-wrap items-center gap-x-4 gap-y-1 sm:w-auto sm:justify-end">
                    <span
                      className="min-w-0 flex-1 truncate font-warm-body text-warm-body-md sm:flex-none"
                      title={entry.description}
                    >
                      {entry.description}
                    </span>
                    <StatusBadge
                      status={entry.status}
                      className={STATUS_PILL_CLASSES[entry.status] ?? ''}
                    />
                    <span
                      dir="ltr"
                      className="shrink-0 whitespace-nowrap font-warm-mono text-warm-mono-md tabular-nums"
                    >
                      {formatMoney(entry.totalDebit)}
                    </span>
                    <ChevronDownIcon
                      className={`h-4 w-4 shrink-0 text-light-on-surface-variant transition-transform duration-100 dark:text-dark-on-surface-variant ${expanded ? 'rotate-180' : ''}`}
                    />
                  </div>
                </div>

                {expanded && (
                  <div className="border-t border-light-outline-variant px-gutter-lg pb-gutter-lg dark:border-dark-outline-variant">
                    <div className="flex flex-wrap items-center gap-gutter-sm pt-gutter-md">
                      <button
                        type="button"
                        onClick={() => navigate(`/accounting/journal-entries/${entry.id}`)}
                        className="inline-flex min-h-[36px] items-center justify-center gap-1 rounded-warm border border-light-outline-variant bg-light-surface-container-lowest px-gutter-md font-warm-label text-warm-label-md text-light-on-surface hover:bg-light-surface-container dark:border-dark-outline-variant dark:bg-dark-surface-container-lowest dark:text-dark-on-surface dark:hover:bg-dark-surface-container"
                      >
                        عرض القيد
                        <ArrowIcon className="h-4 w-4 rtl:scale-x-[-1]" />
                      </button>
                      {canPost && (entry.status === 'draft' || entry.status === 'posted') && (
                        <>
                        {entry.status === 'draft' && (
                          <button
                            type="button"
                            onClick={(e) => { e.stopPropagation(); handlePost(entry.id); }}
                            disabled={postMutation.isPending}
                            className="inline-flex min-h-[36px] items-center justify-center gap-1 rounded-warm border border-light-success bg-light-success-container px-gutter-md font-warm-label text-warm-label-md text-light-on-success-container hover:brightness-95 disabled:opacity-50 dark:border-dark-success dark:bg-dark-success-container dark:text-dark-on-success-container"
                          >
                            <CheckCircleIcon className="h-4 w-4" />
                            ترحيل
                          </button>
                        )}
                        {entry.status === 'posted' && (
                          <button
                            type="button"
                            onClick={(e) => { e.stopPropagation(); setReverseId(entry.id); }}
                            className="inline-flex min-h-[36px] items-center justify-center gap-1 rounded-warm border border-light-warning bg-light-warning-container px-gutter-md font-warm-label text-warm-label-md text-light-on-warning-container hover:brightness-95 dark:border-dark-warning dark:bg-dark-warning-container dark:text-dark-on-warning-container"
                          >
                            <ReverseIcon className="h-4 w-4" />
                            عكس
                          </button>
                        )}
                        </>
                      )}
                    </div>
                    {/* Source document link */}
                    {(() => {
                      const sourceLink = resolveSourceDocument(entry.sourceModule, entry.sourceDocumentType, entry.sourceDocumentId);
                      return sourceLink ? (
                        <div className="mb-gutter-md pt-gutter-md">
                          <button
                            type="button"
                            onClick={() => navigate(sourceLink.route)}
                            className="inline-flex flex-wrap items-center gap-1 font-warm-label text-warm-label-md text-light-primary hover:underline dark:text-dark-primary"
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
                          <tr className="border-b border-light-outline-variant bg-light-surface-container text-light-on-surface-variant dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface-variant">
                            <th className="px-3 py-2 text-start font-warm-label text-warm-label-sm">الحساب</th>
                            <th className="px-3 py-2 text-start font-warm-label text-warm-label-sm">الكود</th>
                            {/* E8: this was the ONLY page that start-aligned
                                debit/credit, so the same two figures sat at
                                opposite edges here and at the end edge in every
                                other financial table in the module. */}
                            <th className="px-3 py-2 text-end font-warm-label text-warm-label-sm">مدين</th>
                            <th className="px-3 py-2 text-end font-warm-label text-warm-label-sm">دائن</th>
                            <th className="px-3 py-2 text-start font-warm-label text-warm-label-sm">الوصف</th>
                          </tr>
                        </thead>
                        <tbody>
                          {entry.lines.map((line: JournalLine) => (
                            <tr
                              key={line.id}
                              className="border-b border-light-outline-variant last:border-0 hover:bg-light-surface-container-low dark:border-dark-outline-variant dark:hover:bg-dark-surface-container-low"
                            >
                              <td className="px-3 py-2">{line.accountName}</td>
                              <td className="px-3 py-2 font-warm-mono text-warm-mono-sm">
                                <bdi dir="ltr">{line.accountCode}</bdi>
                              </td>
                              <td className="px-3 py-2 text-end font-mono text-xs tabular-nums whitespace-nowrap">{line.debit > 0 ? formatMoney(line.debit) : ''}</td>
                              <td className="px-3 py-2 text-end font-mono text-xs tabular-nums whitespace-nowrap">{line.credit > 0 ? formatMoney(line.credit) : ''}</td>
                              <td className="max-w-[220px] truncate px-3 py-2 text-xs text-light-on-surface-variant dark:text-dark-on-surface-variant" title={line.description ?? ''}>{line.description ?? ''}</td>
                            </tr>
                          ))}
                        </tbody>
                        <tfoot>
                          <tr className="border-t border-light-outline-variant bg-light-surface-container font-warm-label text-warm-label-md dark:border-dark-outline-variant dark:bg-dark-surface-container">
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
              </article>
            );
          })}
          <PaginationControls
            pageIndex={pageIndex}
            // The total is unknown with cursor pagination: one extra page is
            // offered exactly while the service reports more rows.
            pageCount={hasMore ? pageIndex + 2 : pageIndex + 1}
            totalItems={-1}
            pageSize={pageSize}
            onPageChange={handlePageChange}
            onPageSizeChange={handlePageSizeChange}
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
