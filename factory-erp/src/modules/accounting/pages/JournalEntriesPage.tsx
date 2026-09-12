import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useJournalEntries } from '../hooks/useJournalEntries';
import { StatusBadge } from '../../../components/data-display/StatusBadge';
import { resolveSourceDocument, sourceDocumentTypeLabel } from '../../../lib/sourceDocumentResolver';
import type { JournalLine, JournalSourceModule } from '../../../types/firebase/journal_entries';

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
    return ts.toDate().toLocaleDateString('ar-SA');
  } catch {
    return '-';
  }
}

function formatMoney(amount: number): string {
  return amount.toLocaleString('ar-SA', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export default function JournalEntriesPage() {
  const navigate = useNavigate();
  const [statusFilter, setStatusFilter] = useState<'draft' | 'posted' | 'reversed' | ''>('posted');
  const [sourceFilter, setSourceFilter] = useState<JournalSourceModule | ''>('');
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const { data: entries, isLoading, error } = useJournalEntries({
    status: statusFilter || undefined,
    sourceModule: sourceFilter || undefined,
  });

  const filteredEntries = useMemo(() => {
    if (!entries) return [];
    if (!sourceFilter) return entries;
    return entries.filter((e) => e.sourceModule === sourceFilter);
  }, [entries, sourceFilter]);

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
          {filteredEntries.map((entry) => (
            <div key={entry.id} className="rounded-lg border bg-card">
              {/* div, not button: the row contains action buttons and button
              nesting is invalid HTML (React hydration warning). */}
              <div
                role="button"
                tabIndex={0}
                onClick={() => setExpandedId(expandedId === entry.id ? null : entry.id)}
                onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setExpandedId(expandedId === entry.id ? null : entry.id); } }}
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
                  <span className="text-xs text-muted-foreground">{SOURCE_MODULE_LABELS[entry.sourceModule] ?? entry.sourceModule}</span>
                  <span className="text-xs text-muted-foreground">{sourceDocumentTypeLabel(entry.sourceDocumentType)}</span>
                </div>
                <div className="flex items-center gap-4">
                  <span className="text-sm font-medium">{entry.description}</span>
                  <StatusBadge status={entry.status} />
                  <span className="text-sm font-mono">{formatMoney(entry.totalDebit)}</span>
                  <svg
                    className={`h-4 w-4 text-muted-foreground transition-transform ${expandedId === entry.id ? 'rotate-180' : ''}`}
                    fill="none"
                    viewBox="0 0 24 24"
                    stroke="currentColor"
                  >
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                  </svg>
                </div>
              </div>

              {expandedId === entry.id && (
                <div className="border-t px-4 pb-4">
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
        </div>
      )}
    </div>
  );
}
