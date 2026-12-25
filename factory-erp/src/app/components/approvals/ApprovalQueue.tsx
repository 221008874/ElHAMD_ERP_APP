import { fmtNum } from '../../../lib/arLocale';
import type { ApprovalItem, ApprovalPermissions } from './approvalModel';
import { isActionable } from './approvalModel';
import { DocNumber, InboxIcon, LockIcon, Money, RefreshIcon } from './WarmBits';

interface ApprovalQueueProps {
  items: ApprovalItem[];
  selectedKey: string | null;
  onSelect: (key: string) => void;
  isLoading: boolean;
  isFetching: boolean;
  error: string | null;
  onRetry: () => void;
  breakdown: { requisitions: number; purchaseOrders: number };
  permissions: ApprovalPermissions;
  className?: string;
}

function QueueSkeleton() {
  return (
    <div className="flex flex-col gap-gutter-sm p-gutter-lg" role="status" aria-live="polite">
      <span className="sr-only">جارٍ تحميل طلبات الاعتماد…</span>
      {[0, 1, 2].map((row) => (
        <div
          key={row}
          aria-hidden="true"
          className="h-[76px] animate-pulse rounded-warm bg-light-surface-container-high dark:bg-dark-surface-container-high"
        />
      ))}
    </div>
  );
}

/**
 * The pending queue: one row per document awaiting a decision, newest first.
 * Rows are buttons, so the whole list is keyboard reachable and each row can be
 * entered with Enter/Space.
 */
export function ApprovalQueue({
  items,
  selectedKey,
  onSelect,
  isLoading,
  isFetching,
  error,
  onRetry,
  breakdown,
  permissions,
  className = '',
}: ApprovalQueueProps) {
  // The heading promises items awaiting THIS user's decision, so it counts the
  // actionable ones; read-only items stay listed (with the reason) but are
  // reported separately.
  const actionableCount = items.filter((item) => isActionable(item, permissions)).length;
  const readOnlyCount = items.length - actionableCount;

  return (
    <section
      aria-labelledby="approval-queue-heading"
      className={`flex flex-col overflow-hidden rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest dark:border-dark-outline-variant dark:bg-dark-surface-container-low ${className}`}
    >
      <header className="flex flex-wrap items-center justify-between gap-gutter-sm border-b border-light-outline-variant px-gutter-lg py-gutter-md dark:border-dark-outline-variant">
        <div className="min-w-0">
          <h2
            id="approval-queue-heading"
            className="font-warm-headline text-warm-headline-sm text-light-on-surface dark:text-dark-on-surface"
          >
            طلبات بانتظار قرارك (<bdi dir="ltr">{fmtNum(actionableCount)}</bdi>)
          </h2>
          <p className="mt-gutter-xs font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
            {error
              ? 'تعذّر تحميل بعض المصادر.'
              : `طلبات شراء ${fmtNum(breakdown.requisitions)} • أوامر شراء ${fmtNum(breakdown.purchaseOrders)}${
                  readOnlyCount > 0 ? ` • ${fmtNum(readOnlyCount)} للقراءة فقط` : ''
                }`}
          </p>
        </div>
        <button
          type="button"
          onClick={onRetry}
          disabled={isFetching}
          aria-label="تحديث قائمة الاعتمادات"
          className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-warm border border-light-outline-variant text-light-on-surface-variant transition-colors hover:bg-light-surface-container hover:text-light-on-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary/40 disabled:cursor-not-allowed disabled:opacity-50 dark:border-dark-outline-variant dark:text-dark-on-surface-variant dark:hover:bg-dark-surface-container dark:hover:text-dark-on-surface dark:focus-visible:ring-dark-primary/40"
        >
          <RefreshIcon className={isFetching ? 'animate-spin' : ''} />
        </button>
      </header>

      {isLoading ? (
        <QueueSkeleton />
      ) : error ? (
        <div role="alert" className="flex flex-col items-start gap-gutter-sm p-gutter-lg">
          <p className="font-warm-body text-warm-body-sm text-light-error dark:text-dark-error">{error}</p>
          <button
            type="button"
            onClick={onRetry}
            disabled={isFetching}
            className="inline-flex min-h-[44px] items-center justify-center rounded-warm border border-light-outline-variant px-gutter-lg font-warm-label text-warm-label-md text-light-on-surface transition-colors hover:bg-light-surface-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary/40 disabled:opacity-50 dark:border-dark-outline-variant dark:text-dark-on-surface dark:hover:bg-dark-surface-container dark:focus-visible:ring-dark-primary/40"
          >
            {isFetching ? 'جارٍ إعادة المحاولة…' : 'إعادة المحاولة'}
          </button>
        </div>
      ) : items.length === 0 ? (
        <div className="flex flex-col items-center gap-gutter-sm p-section text-center">
          <InboxIcon className="h-8 w-8 text-light-on-surface-variant dark:text-dark-on-surface-variant" />
          <p className="font-warm-title text-warm-title-sm text-light-on-surface dark:text-dark-on-surface">
            لا توجد طلبات بانتظار قرارك
          </p>
          <p className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
            المصادر المدعومة حالياً: طلبات الشراء «المُرسلة» وأوامر الشراء «المسودة». لا يوجد منها
            شيء معلّق الآن.
          </p>
        </div>
      ) : (
        <ul className="flex flex-col divide-y divide-light-outline-variant dark:divide-dark-outline-variant">
          {items.map((item) => {
            const isSelected = item.key === selectedKey;
            const locked = !isActionable(item, permissions);
            return (
              <li key={item.key}>
                <button
                  type="button"
                  onClick={() => onSelect(item.key)}
                  aria-current={isSelected ? 'true' : undefined}
                  className={`flex w-full flex-col gap-gutter-xs border-s-4 p-gutter-lg text-start transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-light-primary/40 dark:focus-visible:ring-dark-primary/40 ${
                    isSelected
                      ? 'border-light-primary bg-light-surface-container-low dark:border-dark-primary dark:bg-dark-surface-container'
                      : 'border-transparent hover:bg-light-surface-container-low dark:hover:bg-dark-surface-container'
                  }`}
                >
                  <span className="flex flex-wrap items-center justify-between gap-gutter-sm">
                    <span className="flex min-w-0 items-center gap-gutter-sm">
                      <span className="shrink-0 rounded-full bg-light-surface-container-high px-gutter-sm py-gutter-xs font-warm-label text-warm-label-sm text-light-on-surface-variant dark:bg-dark-surface-container-high dark:text-dark-on-surface-variant">
                        {item.kindLabel}
                      </span>
                      <DocNumber className="truncate text-light-primary dark:text-dark-primary">
                        {item.number}
                      </DocNumber>
                    </span>
                    <Money value={item.amount} size="sm" className="text-light-on-surface dark:text-dark-on-surface" />
                  </span>
                  <span className="font-warm-title text-warm-title-sm text-light-on-surface dark:text-dark-on-surface">
                    {item.title}
                  </span>
                  <span className="flex flex-wrap items-center justify-between gap-gutter-sm font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    <span>{item.meta}</span>
                    {locked ? (
                      <span className="inline-flex items-center gap-gutter-xs rounded-full bg-light-surface-container-high px-gutter-sm py-gutter-xs text-light-on-surface-variant dark:bg-dark-surface-container-high dark:text-dark-on-surface-variant">
                        <LockIcon />
                        قراءة فقط
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-gutter-xs rounded-full bg-light-warning-container px-gutter-sm py-gutter-xs text-light-on-warning-container dark:bg-dark-warning-container dark:text-dark-on-warning-container">
                        دورك في الاعتماد
                      </span>
                    )}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
