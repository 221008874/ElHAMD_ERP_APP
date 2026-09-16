import { useParams, useNavigate, Link } from 'react-router-dom';
import { useJournalEntry } from '../hooks/useJournalEntries';
import { StatusBadge } from '../../../components/data-display/StatusBadge';
import { resolveSourceDocument, sourceModuleLabel, sourceDocumentTypeLabel } from '../../../lib/sourceDocumentResolver';
import type { JournalLine } from '../../../types/firebase/journal_entries';

function formatDate(ts: { toDate(): Date } | undefined): string {
  if (!ts) return '-';
  try {
    return ts.toDate().toLocaleDateString('ar-SA');
  } catch {
    return '-';
  }
}

function formatMoney(amount: number): string {
  return amount.toLocaleString('ar-SA', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export default function JournalEntryDetailPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { data: entry, isLoading, error } = useJournalEntry(id ?? '');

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
        <p className="text-sm text-destructive">فشل تحميل القيد: {(error as Error)?.message}</p>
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
      {/* Header */}
      <div className="flex items-start justify-between">
        <div>
          <div className="flex items-center gap-3">
            <button
              onClick={() => navigate('/accounting/journal-entries')}
              className="rounded-md border bg-card px-3 py-1.5 text-sm font-medium hover:bg-accent"
            >
              ← العودة
            </button>
            <h1 className="text-2xl font-bold tracking-tight">قيد يومية {entry.entryNumber}</h1>
            <StatusBadge status={entry.status} />
          </div>
          <p className="mt-1 text-sm text-muted-foreground">{entry.description}</p>
        </div>
        <div className="text-sm text-muted-foreground">
          {formatDate(entry.entryDate)}
        </div>
      </div>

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
          <div>
            <p className="text-xs text-muted-foreground">رقم المستند</p>
            <p className="font-mono text-xs">{sourceLink ? sourceLink.label : entry.sourceDocumentId}</p>
          </div>
        </div>
        {sourceLink && (
          <div className="mt-3">
            <Link
              to={sourceLink.route}
              className="inline-flex items-center gap-1 text-sm font-medium text-primary hover:underline"
            >
              عرض المستند الأصلي ←
              <span className="text-xs text-muted-foreground">({sourceLink.label})</span>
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
          <table className="w-full text-sm">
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
                  <td className="px-3 py-2 font-mono text-xs text-muted-foreground">{idx + 1}</td>
                  <td className="px-3 py-2 font-medium">{line.accountName}</td>
                  <td className="px-3 py-2 font-mono text-xs">{line.accountCode}</td>
                  <td className="px-3 py-2 text-end font-mono">
                    {line.debit > 0 ? formatMoney(line.debit) : ''}
                  </td>
                  <td className="px-3 py-2 text-end font-mono">
                    {line.credit > 0 ? formatMoney(line.credit) : ''}
                  </td>
                  <td className="px-3 py-2 text-xs text-muted-foreground">{line.description ?? ''}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="border-t-2 bg-muted/50 font-semibold">
                <td colSpan={3} className="px-3 py-2 text-start">المجموع</td>
                <td className="px-3 py-2 text-end font-mono">{formatMoney(entry.totalDebit)}</td>
                <td className="px-3 py-2 text-end font-mono">{formatMoney(entry.totalCredit)}</td>
                <td></td>
              </tr>
            </tfoot>
          </table>
        </div>
      </div>

      {/* Metadata */}
      <div className="rounded-lg border bg-card p-4">
        <h3 className="mb-3 text-sm font-semibold text-muted-foreground">معلومات إضافية</h3>
        <div className="grid gap-4 sm:grid-cols-3 text-sm">
          <div>
            <p className="text-xs text-muted-foreground">رقم القيد</p>
            <p className="font-mono">{entry.entryNumber}</p>
          </div>
          <div>
            <p className="text-xs text-muted-foreground">العملة</p>
            <p>{entry.currency}</p>
          </div>
          <div>
            <p className="text-xs text-muted-foreground">تاريخ الإنشاء</p>
            <p>{formatDate(entry.createdAt)}</p>
          </div>
        </div>
      </div>
    </div>
  );
}
