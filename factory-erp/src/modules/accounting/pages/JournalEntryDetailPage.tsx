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
      await reverseMutation.mutateAsync({ id: entry.id, reversalDate: new Date(reverseDate) });
      toast({ type: 'success', title: 'تم العكس', description: 'تم إنشاء القيد العكسي.' });
      setReverseOpen(false);
    } catch (e) {
      toast({ type: 'error', title: 'خطأ', description: toUserMessage(e, { fallback: 'فشل عكس القيد' }) });
    }
  };

  if (isLoading) {
    return (
      <div className="flex items-center justify-center py-12">
        <div className="h-8 w-8 animate-spin rounded-full border-4 border-primary border-t-transparent" />
      </div>
    );
  }

  if (error) {
    return (
      <div className="p-8 text-center">
        <p className="text-sm text-destructive">{toUserMessage(error, { fallback: 'فشل تحميل القيد.' })}</p>
        <button onClick={() => navigate('/accounting/journal-entries')} className="mt-4 text-sm text-primary hover:underline">
          العودة لقيود اليومية
        </button>
      </div>
    );
  }

  if (!entry) {
    return (
      <div className="p-8 text-center text-muted-foreground">
        القيد غير موجود.
        <button onClick={() => navigate('/accounting/journal-entries')} className="mt-4 block text-sm text-primary hover:underline">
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
    <div className="space-y-6">
      {/* Header — B28. `flex items-start justify-between` with no wrap held a
          back button, a long `h1`, a badge and up to two action buttons
          (~600px) beside a date, in a 272px card at 320px. The right-hand
          group was pushed off the card, so "ترحيل" and "عكس" — the only two
          ways to post or reverse a journal entry — were unreachable. The row
          now wraps, the title is allowed to shrink and truncate, and
          `tracking-tight` is gone (Arabic is cursive). */}
      <section className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-outline-variant bg-surface-container-lowest p-4">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <button
            onClick={() => navigate('/accounting/journal-entries')}
            className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-md border bg-card px-3 py-1.5 text-sm font-medium hover:bg-accent"
          >
            {/* C12: `←` in RTL points forward. */}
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
            العودة
          </button>
          <h1 className="min-w-0 truncate text-xl font-bold sm:text-2xl" title={`قيد يومية ${entry.entryNumber}`}>
            قيد يومية <bdi dir="ltr">{entry.entryNumber}</bdi>
          </h1>
          <StatusBadge status={entry.status} />
          {canPost && entry.status === 'draft' && (
            <button
              onClick={handlePost}
              disabled={postMutation.isPending}
              className="shrink-0 whitespace-nowrap rounded-md border bg-card px-3 py-1.5 text-sm font-medium text-green-600 hover:bg-green-50 disabled:opacity-50"
            >
              ترحيل
            </button>
          )}
          {canPost && entry.status === 'posted' && (
            <button
              onClick={() => setReverseOpen(true)}
              className="shrink-0 whitespace-nowrap rounded-md border border-error/60 bg-card px-3 py-1.5 text-sm font-medium text-error hover:bg-error/10"
            >
              عكس
            </button>
          )}
          <button
            type="button"
            onClick={() => window.print()}
            className="shrink-0 whitespace-nowrap rounded-md border border-outline-variant bg-surface-container-lowest px-3 py-1.5 text-sm font-medium text-foreground hover:bg-surface-container"
          >
            طباعة القيد
          </button>
        </div>
        <div className="shrink-0 whitespace-nowrap text-sm text-muted-foreground">
          {formatDate(entry.entryDate)}
        </div>
        <p className="w-full text-sm text-muted-foreground">{entry.description}</p>
      </section>

      {/* Source Document */}
      <div className="rounded-lg border bg-card p-4">
        <h3 className="mb-3 text-sm font-semibold text-muted-foreground">المستند المصدر</h3>
        <div className="grid gap-4 sm:grid-cols-3">
          <div>
            <p className="text-xs text-muted-foreground">الوحدة</p>
            <p className="font-medium">{sourceModuleLabel(entry.sourceModule)}</p>
          </div>
          <div>
            <p className="text-xs text-muted-foreground">نوع المستند</p>
            <p className="font-medium">{sourceDocumentTypeLabel(entry.sourceDocumentType)}</p>
          </div>
          <div className="min-w-0">
            <p className="text-xs text-muted-foreground">رقم المستند</p>
            {/* C13: the fallback is a RAW Firestore id (~20 chars) rendered in
                the same cell as an Arabic label. It is a Latin identifier, so
                it goes in a `dir="ltr"` block container with a width cap —
                `truncate` on an inline `<span>` in an auto-layout cell never
                engages, so the id previously blew the column out. */}
            <p
              dir="ltr"
              className="block max-w-[240px] truncate font-mono text-xs"
              title={sourceLink ? sourceLink.label : entry.sourceDocumentId}
            >
              {sourceLink ? sourceLink.label : entry.sourceDocumentId}
            </p>
          </div>
        </div>
        {sourceLink && (
          <div className="mt-3">
            {/* C12: no parenthesised Latin tail — the parentheses mirror to the
                wrong side — and the chevron is an SVG flipped for RTL rather
                than a `←` glyph. */}
            <Link
              to={sourceLink.route}
              className="inline-flex flex-wrap items-center gap-1 text-sm font-medium text-primary hover:underline"
            >
              <span>عرض المستند الأصلي</span>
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
              <bdi dir="ltr" className="text-xs text-muted-foreground">{sourceLink.label}</bdi>
            </Link>
          </div>
        )}
      </div>

      {/* Reversal Chain */}
      {(entry.reversesEntryId || entry.reversedByEntryId) && (
        <div className="rounded-lg border bg-card p-4">
          <h3 className="mb-3 text-sm font-semibold text-muted-foreground">سلسلة العكس</h3>
          <div className="grid gap-4 sm:grid-cols-2">
            {entry.reversesEntryId && (
              <div>
                <p className="text-xs text-muted-foreground">يعكس القيد</p>
                <Link
                  to={`/accounting/journal-entries/${entry.reversesEntryId}`}
                  className="text-sm font-medium text-primary hover:underline"
                >
                  عرض القيد الأصلي
                </Link>
              </div>
            )}
            {entry.reversedByEntryId && (
              <div>
                <p className="text-xs text-muted-foreground">تم عكسه بواسطة</p>
                <Link
                  to={`/accounting/journal-entries/${entry.reversedByEntryId}`}
                  className="text-sm font-medium text-primary hover:underline"
                >
                  عرض قيد العكس
                </Link>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Journal Lines */}
      <div className="rounded-lg border bg-card p-4">
        <h3 className="mb-3 text-sm font-semibold text-muted-foreground">بنود القيد</h3>
        <div className="overflow-x-auto rounded-lg border">
          <table className="w-full min-w-[640px] text-sm">
            <thead>
              <tr className="border-b bg-muted/50">
                <th className="px-3 py-2 text-start text-xs font-medium text-muted-foreground">#</th>
                <th className="px-3 py-2 text-start text-xs font-medium text-muted-foreground">الحساب</th>
                <th className="px-3 py-2 text-start text-xs font-medium text-muted-foreground">الكود</th>
                <th className="px-3 py-2 text-end text-xs font-medium text-muted-foreground">مدين</th>
                <th className="px-3 py-2 text-end text-xs font-medium text-muted-foreground">دائن</th>
                <th className="px-3 py-2 text-start text-xs font-medium text-muted-foreground">البيان</th>
              </tr>
            </thead>
            <tbody>
              {entry.lines.map((line: JournalLine, idx: number) => (
                <tr key={line.id} className="border-b last:border-0 hover:bg-muted/30">
                  <td className="px-3 py-2 font-mono text-xs text-muted-foreground"><bdi dir="ltr">{idx + 1}</bdi></td>
                  <td className="px-3 py-2 font-medium">{line.accountName}</td>
                  <td className="px-3 py-2 font-mono text-xs"><bdi dir="ltr">{line.accountCode}</bdi></td>
                  <td className="px-3 py-2 text-end font-mono tabular-nums whitespace-nowrap">
                    {line.debit > 0 ? formatMoney(line.debit) : ''}
                  </td>
                  <td className="px-3 py-2 text-end font-mono tabular-nums whitespace-nowrap">
                    {line.credit > 0 ? formatMoney(line.credit) : ''}
                  </td>
                  <td className="max-w-[280px] truncate px-3 py-2 text-xs text-muted-foreground" title={line.description ?? ''}>{line.description ?? ''}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="border-t-2 bg-muted/50 font-semibold">
                <td colSpan={3} className="px-3 py-2 text-start">المجموع</td>
                <td className="px-3 py-2 text-end font-mono tabular-nums whitespace-nowrap">{formatMoney(entry.totalDebit)}</td>
                <td className="px-3 py-2 text-end font-mono tabular-nums whitespace-nowrap">{formatMoney(entry.totalCredit)}</td>
                <td />
              </tr>
            </tfoot>
          </table>
        </div>
      </div>

      {/* Metadata */}
      <div className="rounded-lg border bg-card p-4">
        <h3 className="mb-3 text-sm font-semibold text-muted-foreground">معلومات إضافية</h3>
        <div className="grid gap-4 sm:grid-cols-3 text-sm">
          <div className="min-w-0">
            <p className="text-xs text-muted-foreground">رقم القيد</p>
            <p dir="ltr" className="block max-w-[240px] truncate font-mono">{entry.entryNumber}</p>
          </div>
          <div className="min-w-0">
            <p className="text-xs text-muted-foreground">العملة</p>
            <p className="min-w-0 truncate" title={entry.currency}><bdi dir="ltr">{entry.currency}</bdi></p>
          </div>
          <div className="min-w-0">
            <p className="text-xs text-muted-foreground">تاريخ الإنشاء</p>
            <p className="whitespace-nowrap">{formatDate(entry.createdAt)}</p>
          </div>
        </div>
      </div>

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
