import { useState } from 'react';
import { useParams, useNavigate, Link } from 'react-router-dom';
import { useAuthStore } from '../../../stores/authStore';
import { useJournalEntry, usePostJournalEntry, useReverseJournalEntry } from '../hooks/useJournalEntries';
import { StatusBadge } from '../../../components/data-display/StatusBadge';
import { ConfirmDialog } from '../../../components/feedback/ConfirmDialog';
import { TextField } from '../../../components/forms/TextField';
import { useToast } from '../../../components/feedback/toast/Toast';
import { resolveSourceDocument, sourceModuleLabel, sourceDocumentTypeLabel } from '../../../lib/sourceDocumentResolver';
import type { JournalLine } from '../../../types/firebase/journal_entries';
import { toUserMessage } from '../../../lib/errorMessages';
import { prepareGovernedExport, type GovernedExport } from '../../../lib/document/exportDocument';
import { DocumentPrintDialog } from '../../../lib/document/DocumentPrintDialog';
import { buildJournalPrintDocument } from '../lib/journalPrintDocument';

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

/** Warm palette per posting status - layered on top of StatusBadge's Arabic
 *  label, never replacing it (status is never carried by colour alone). */
const STATUS_PILL_CLASSES: Record<string, string> = {
  posted:
    'bg-light-success-container text-light-on-success-container dark:bg-dark-success-container dark:text-dark-on-success-container',
  draft:
    'bg-light-warning-container text-light-on-warning-container dark:bg-dark-warning-container dark:text-dark-on-warning-container',
  reversed:
    'bg-light-surface-container-high text-light-on-surface-variant dark:bg-dark-surface-container-high dark:text-dark-on-surface-variant',
};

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

function ArrowIcon({ className = '' }: { className?: string }) {
  return (
    <svg {...iconProps} className={className}>
      <path d="M5 12h14" />
      <path d="m12 5 7 7-7 7" />
    </svg>
  );
}

function PrinterIcon({ className = '' }: { className?: string }) {
  return (
    <svg {...iconProps} className={className}>
      <path d="M6 9V3h12v6" />
      <path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2" />
      <rect x="6" y="14" width="12" height="8" rx="1" />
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

function CalendarIcon({ className = '' }: { className?: string }) {
  return (
    <svg {...iconProps} className={className}>
      <rect x="3" y="5" width="18" height="16" rx="2" />
      <path d="M16 3v4M8 3v4M3 11h18" />
    </svg>
  );
}

function LinkIcon({ className = '' }: { className?: string }) {
  return (
    <svg {...iconProps} className={className}>
      <path d="M10 13a5 5 0 0 0 7.07 0l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
      <path d="M14 11a5 5 0 0 0-7.07 0l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
    </svg>
  );
}

const cardClass =
  'rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest dark:border-dark-outline-variant dark:bg-dark-surface-container-lowest';
const cardTitleClass =
  'mb-gutter-md flex items-center gap-gutter-xs font-warm-title text-warm-title-md text-light-on-surface dark:text-dark-on-surface';
const fieldLabelClass =
  'font-warm-label text-warm-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant';
const fieldValueClass = 'font-warm-body text-warm-body-md text-light-on-surface dark:text-dark-on-surface';

export default function JournalEntryDetailPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { hasPermission } = useAuthStore();
  const canPost = hasPermission('accounting:write') && hasPermission('accounting:post');
  const { toast } = useToast();
  const { data: entry, isLoading, error } = useJournalEntry(id ?? '');
  const postMutation = usePostJournalEntry();
  const reverseMutation = useReverseJournalEntry();
  const [reverseOpen, setReverseOpen] = useState(false);
  /** The audited print model, set only after the audit row was recorded. */
  const [printDoc, setPrintDoc] = useState<GovernedExport | null>(null);
  const [printing, setPrinting] = useState(false);
  const [reverseDate, setReverseDate] = useState<string>(() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  });

  const handlePost = async () => {
    if (!entry) return;
    try {
      await postMutation.mutateAsync(entry.id);
      toast({ type: 'success', title: 'تم الترحيل', description: 'تم ترحيل القيد.' });
    } catch (e) {
      toast({ type: 'error', title: 'خطأ', description: toUserMessage(e, { fallback: 'فشل ترحيل القيد' }) });
    }
  };

  const handleConfirmReverse = async () => {
    if (!entry) return;
    try {
      await reverseMutation.mutateAsync({ id: entry.id, reversalDate: new Date(`${reverseDate}T00:00:00`) });
      toast({ type: 'success', title: 'تم العكس', description: 'تم إنشاء القيد العكسي.' });
      setReverseOpen(false);
    } catch (e) {
      toast({ type: 'error', title: 'خطأ', description: toUserMessage(e, { fallback: 'فشل عكس القيد' }) });
    }
  };

  /**
   * Print through the governed pipeline: hash the document, mint an export id,
   * record the audit row, and only then show the print sheet. A refusal
   * surfaces its own error and produces no document (the previous
   * `window.print()` printed the screen with no hash and no audit row).
   */
  const handlePrint = async () => {
    if (!entry) return;
    setPrinting(true);
    try {
      const governed = await prepareGovernedExport(buildJournalPrintDocument(entry), 'print');
      if (governed) setPrintDoc(governed);
    } finally {
      setPrinting(false);
    }
  };

  if (isLoading) {
    return (
      <div className="stitch-warm flex items-center justify-center py-section">
        <div
          role="status"
          aria-label="جارٍ تحميل القيد"
          className="h-8 w-8 animate-spin rounded-full border-4 border-light-primary border-t-transparent dark:border-dark-primary"
        />
      </div>
    );
  }

  if (error) {
    return (
      <div className="stitch-warm flex flex-col items-center gap-gutter-sm py-section text-center">
        <p role="alert" className="font-warm-body text-warm-body-md text-light-error dark:text-dark-error">
          {toUserMessage(error, { fallback: 'فشل تحميل القيد.' })}
        </p>
        <button
          type="button"
          onClick={() => navigate('/accounting/journal-entries')}
          className="whitespace-nowrap font-warm-label text-warm-label-md text-light-primary hover:underline dark:text-dark-primary"
        >
          العودة لقيود اليومية
        </button>
      </div>
    );
  }

  if (!entry) {
    return (
      <div className="stitch-warm flex flex-col items-center gap-gutter-sm py-section text-center font-warm-body text-warm-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
        القيد غير موجود.
        <button
          type="button"
          onClick={() => navigate('/accounting/journal-entries')}
          className="whitespace-nowrap font-warm-label text-warm-label-md text-light-primary hover:underline dark:text-dark-primary"
        >
          العودة لقيود اليومية
        </button>
      </div>
    );
  }

  const sourceLink = resolveSourceDocument(
    entry.sourceModule,
    entry.sourceDocumentType,
    entry.sourceDocumentId,
  );

  return (
    <div className="stitch-warm flex flex-col gap-gutter-xl bg-light-surface font-warm-body text-light-on-surface dark:bg-dark-surface dark:text-dark-on-surface">
      {/* Header card */}
      <section className={`${cardClass} p-gutter-lg`}>
        {/* B28. `flex items-start justify-between` with no wrap held a back
            button, a long `h1`, a badge and up to two action buttons (~600px)
            beside a date, in a 272px card at 320px. The right-hand group was
            pushed off the card, so "ترحيل" and "عكس" - the only two ways to
            post or reverse a journal entry - were unreachable. The row now
            wraps, the title is allowed to shrink and truncate, and
            `tracking-tight` is gone (Arabic is cursive). */}
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => navigate('/accounting/journal-entries')}
            className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-warm border border-light-outline-variant bg-light-surface-container-lowest px-3 py-1.5 font-warm-label text-warm-label-md text-light-on-surface hover:bg-light-surface-container dark:border-dark-outline-variant dark:bg-dark-surface-container-lowest dark:text-dark-on-surface dark:hover:bg-dark-surface-container"
          >
            {/* C12: `←` in RTL points forward. */}
            <ArrowIcon className="inline-block h-4 w-4 rtl:scale-x-[-1]" />
            العودة
          </button>
          <h1
            className="min-w-0 truncate font-warm-headline text-warm-headline-md text-light-on-surface sm:text-warm-headline-lg dark:text-dark-on-surface"
            title={`قيد يومية ${entry.entryNumber}`}
          >
            قيد يومية{' '}
            <bdi dir="ltr" className="font-warm-mono">
              {entry.entryNumber}
            </bdi>
          </h1>
          <StatusBadge status={entry.status} className={STATUS_PILL_CLASSES[entry.status] ?? ''} />
          {canPost && entry.status === 'draft' && (
            <button
              type="button"
              onClick={handlePost}
              disabled={postMutation.isPending}
              className="inline-flex min-h-[36px] shrink-0 items-center gap-1 whitespace-nowrap rounded-warm border border-light-success bg-light-success-container px-3 font-warm-label text-warm-label-md text-light-on-success-container hover:brightness-95 disabled:opacity-50 dark:border-dark-success dark:bg-dark-success-container dark:text-dark-on-success-container"
            >
              <CheckCircleIcon className="h-4 w-4" />
              ترحيل
            </button>
          )}
          {canPost && entry.status === 'posted' && (
            <button
              type="button"
              onClick={() => setReverseOpen(true)}
              className="inline-flex min-h-[36px] shrink-0 items-center gap-1 whitespace-nowrap rounded-warm border border-light-warning bg-light-warning-container px-3 font-warm-label text-warm-label-md text-light-on-warning-container hover:brightness-95 dark:border-dark-warning dark:bg-dark-warning-container dark:text-dark-on-warning-container"
            >
              <ReverseIcon className="h-4 w-4" />
              عكس
            </button>
          )}
          <button
            type="button"
            onClick={() => { void handlePrint(); }}
            disabled={printing}
            className="inline-flex min-h-[36px] shrink-0 items-center gap-1 whitespace-nowrap rounded-warm border border-light-outline-variant bg-light-surface-container-lowest px-3 font-warm-label text-warm-label-md text-light-on-surface hover:bg-light-surface-container disabled:opacity-50 dark:border-dark-outline-variant dark:bg-dark-surface-container-lowest dark:text-dark-on-surface dark:hover:bg-dark-surface-container"
          >
            <PrinterIcon className="h-4 w-4" />
            {printing ? 'جارٍ التوثيق…' : 'طباعة القيد'}
          </button>
        </div>

        <div className="mt-gutter-md flex flex-wrap items-center gap-x-gutter-lg gap-y-gutter-sm border-t border-light-outline-variant pt-gutter-md dark:border-dark-outline-variant">
          <span className="inline-flex items-center gap-1 font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
            <CalendarIcon className="h-4 w-4" />
            تاريخ القيد:
            <bdi dir="ltr" className="font-warm-mono tabular-nums">
              {formatDate(entry.entryDate)}
            </bdi>
          </span>
          <span className="inline-flex items-center gap-1 font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
            العملة:
            <bdi dir="ltr" className="font-warm-mono">
              {entry.currency}
            </bdi>
          </span>
          <span className="inline-flex items-center gap-1 font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
            إجمالي المدين:
            <bdi dir="ltr" className="font-warm-mono tabular-nums">
              {formatMoney(entry.totalDebit)}
            </bdi>
          </span>
          <span className="inline-flex items-center gap-1 font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
            إجمالي الدائن:
            <bdi dir="ltr" className="font-warm-mono tabular-nums">
              {formatMoney(entry.totalCredit)}
            </bdi>
          </span>
        </div>

        <p className="mt-gutter-sm font-warm-body text-warm-body-md text-light-on-surface dark:text-dark-on-surface">
          {entry.description}
        </p>
      </section>

      {/* Source Document */}
      <section className={`${cardClass} p-gutter-lg`}>
        <h2 className={cardTitleClass}>
          <LinkIcon className="h-4 w-4" />
          المستند المصدر
        </h2>
        <div className="grid gap-gutter-lg sm:grid-cols-3">
          <div>
            <p className={fieldLabelClass}>الوحدة</p>
            <p className={fieldValueClass}>{sourceModuleLabel(entry.sourceModule)}</p>
          </div>
          <div>
            <p className={fieldLabelClass}>نوع المستند</p>
            <p className={fieldValueClass}>{sourceDocumentTypeLabel(entry.sourceDocumentType)}</p>
          </div>
          <div className="min-w-0">
            <p className={fieldLabelClass}>رقم المستند</p>
            {/* C13: the fallback is a RAW Firestore id (~20 chars) rendered in
                the same cell as an Arabic label. It is a Latin identifier, so
                it goes in a `dir="ltr"` block container with a width cap -
                `truncate` on an inline `<span>` in an auto-layout cell never
                engages, so the id previously blew the column out. */}
            <p
              dir="ltr"
              className="block max-w-[240px] truncate font-warm-mono text-warm-mono-sm text-light-on-surface dark:text-dark-on-surface"
              title={sourceLink ? sourceLink.label : entry.sourceDocumentId}
            >
              {sourceLink ? sourceLink.label : entry.sourceDocumentId}
            </p>
          </div>
        </div>
        {sourceLink && (
          <div className="mt-gutter-md">
            {/* C12: no parenthesised Latin tail - the parentheses mirror to the
                wrong side - and the chevron is an SVG flipped for RTL rather
                than a `←` glyph. */}
            <Link
              to={sourceLink.route}
              className="inline-flex flex-wrap items-center gap-1 font-warm-label text-warm-label-md text-light-primary hover:underline dark:text-dark-primary"
            >
              <span>عرض المستند الأصلي</span>
              <ArrowIcon className="inline-block h-4 w-4 rtl:scale-x-[-1]" />
              <bdi dir="ltr" className="font-warm-mono text-warm-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                {sourceLink.label}
              </bdi>
            </Link>
          </div>
        )}
      </section>

      {/* Reversal Chain */}
      {(entry.reversesEntryId || entry.reversedByEntryId) && (
        <section className={`${cardClass} p-gutter-lg`}>
          <h2 className={cardTitleClass}>
            <ReverseIcon className="h-4 w-4" />
            سلسلة العكس
          </h2>
          <div className="grid gap-gutter-lg sm:grid-cols-2">
            {entry.reversesEntryId && (
              <div className="rounded-warm border border-light-outline-variant bg-light-surface-container-low p-gutter-md dark:border-dark-outline-variant dark:bg-dark-surface-container-low">
                <p className={fieldLabelClass}>يعكس القيد</p>
                <Link
                  to={`/accounting/journal-entries/${entry.reversesEntryId}`}
                  className="inline-flex flex-wrap items-center gap-1 font-warm-label text-warm-label-md text-light-primary hover:underline dark:text-dark-primary"
                >
                  عرض القيد الأصلي
                  <ArrowIcon className="inline-block h-4 w-4 rtl:scale-x-[-1]" />
                </Link>
              </div>
            )}
            {entry.reversedByEntryId && (
              <div className="rounded-warm border border-light-outline-variant bg-light-surface-container-low p-gutter-md dark:border-dark-outline-variant dark:bg-dark-surface-container-low">
                <p className={fieldLabelClass}>تم عكسه بواسطة</p>
                <Link
                  to={`/accounting/journal-entries/${entry.reversedByEntryId}`}
                  className="inline-flex flex-wrap items-center gap-1 font-warm-label text-warm-label-md text-light-primary hover:underline dark:text-dark-primary"
                >
                  عرض قيد العكس
                  <ArrowIcon className="inline-block h-4 w-4 rtl:scale-x-[-1]" />
                </Link>
              </div>
            )}
          </div>
        </section>
      )}

      {/* Journal Lines */}
      <section className={`${cardClass} p-gutter-lg`}>
        <h2 className={cardTitleClass}>بنود القيد</h2>
        <div className="overflow-x-auto rounded-warm border border-light-outline-variant dark:border-dark-outline-variant">
          <table className="w-full min-w-[640px] text-sm">
            <thead>
              <tr className="border-b border-light-outline-variant bg-light-surface-container text-light-on-surface-variant dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface-variant">
                <th className="px-3 py-2 text-start font-warm-label text-warm-label-sm">#</th>
                <th className="px-3 py-2 text-start font-warm-label text-warm-label-sm">الحساب</th>
                <th className="px-3 py-2 text-start font-warm-label text-warm-label-sm">الكود</th>
                <th className="px-3 py-2 text-end font-warm-label text-warm-label-sm">مدين</th>
                <th className="px-3 py-2 text-end font-warm-label text-warm-label-sm">دائن</th>
                <th className="px-3 py-2 text-start font-warm-label text-warm-label-sm">البيان</th>
              </tr>
            </thead>
            <tbody>
              {entry.lines.map((line: JournalLine, idx: number) => (
                <tr
                  key={line.id}
                  className="border-b border-light-outline-variant last:border-0 hover:bg-light-surface-container-low dark:border-dark-outline-variant dark:hover:bg-dark-surface-container-low"
                >
                  <td className="px-3 py-2 font-warm-mono text-warm-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    <bdi dir="ltr">{idx + 1}</bdi>
                  </td>
                  <td className="px-3 py-2 font-warm-title text-warm-title-sm text-light-on-surface dark:text-dark-on-surface">
                    {line.accountName}
                  </td>
                  <td className="px-3 py-2 font-warm-mono text-warm-mono-sm">
                    <bdi dir="ltr">{line.accountCode}</bdi>
                  </td>
                  <td className="px-3 py-2 text-end font-mono tabular-nums whitespace-nowrap">
                    {line.debit > 0 ? formatMoney(line.debit) : ''}
                  </td>
                  <td className="px-3 py-2 text-end font-mono tabular-nums whitespace-nowrap">
                    {line.credit > 0 ? formatMoney(line.credit) : ''}
                  </td>
                  <td className="max-w-[280px] truncate px-3 py-2 font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant" title={line.description ?? ''}>
                    {line.description ?? ''}
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="border-t-2 border-light-outline-variant bg-light-surface-container font-warm-label text-warm-label-md dark:border-dark-outline-variant dark:bg-dark-surface-container">
                <td colSpan={3} className="px-3 py-2 text-start">المجموع</td>
                <td className="px-3 py-2 text-end font-mono tabular-nums whitespace-nowrap">{formatMoney(entry.totalDebit)}</td>
                <td className="px-3 py-2 text-end font-mono tabular-nums whitespace-nowrap">{formatMoney(entry.totalCredit)}</td>
                <td />
              </tr>
            </tfoot>
          </table>
        </div>
      </section>

      {/* Metadata */}
      <section className={`${cardClass} p-gutter-lg`}>
        <h2 className={cardTitleClass}>معلومات إضافية</h2>
        <div className="grid gap-gutter-lg font-warm-body text-warm-body-md sm:grid-cols-3">
          <div className="min-w-0">
            <p className={fieldLabelClass}>رقم القيد</p>
            <p dir="ltr" className="block max-w-[240px] truncate font-warm-mono text-light-on-surface dark:text-dark-on-surface">
              {entry.entryNumber}
            </p>
          </div>
          <div className="min-w-0">
            <p className={fieldLabelClass}>العملة</p>
            <p className="min-w-0 truncate text-light-on-surface dark:text-dark-on-surface" title={entry.currency}>
              <bdi dir="ltr">{entry.currency}</bdi>
            </p>
          </div>
          <div className="min-w-0">
            <p className={fieldLabelClass}>تاريخ الإنشاء</p>
            <p className="whitespace-nowrap text-light-on-surface dark:text-dark-on-surface">
              {formatDate(entry.createdAt)}
            </p>
          </div>
        </div>
      </section>

      {/* The governed print sheet: export id, SHA-256 and verification QR, all
          backed by the audit row recorded before this was rendered. */}
      {printDoc && (
        <DocumentPrintDialog
          open
          onClose={() => setPrintDoc(null)}
          model={printDoc.model}
          identity={printDoc.identity}
        />
      )}

      <ConfirmDialog
        open={reverseOpen}
        onOpenChange={setReverseOpen}
        title="عكس القيد"
        description={`سيتم عكس القيد ${entry.entryNumber} بمبلغ ${formatMoney(entry.totalDebit)} (${entry.description}). سيُنشأ قيد عكسي بنفس البنود والمبلغ ولا يمكن التراجع.`}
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
