import type { ReactNode } from 'react';
import { fmtNum } from '../../../lib/arLocale';
import type { ApprovalItem, ApprovalPermissions, DecisionAction } from './approvalModel';
import { approvalBlockReason, destructiveBlockReason } from './approvalModel';
import {
  CheckIcon,
  CloseIcon,
  DocNumber,
  LockIcon,
  Money,
  StageIcon,
  WarmDate,
} from './WarmBits';

export interface ApprovalInspectorProps {
  item: ApprovalItem | null;
  permissions: ApprovalPermissions;
  notes: string;
  onNotesChange: (value: string) => void;
  notesError: string | null;
  actionError: string | null;
  pendingDecision: DecisionAction | null;
  onRequestDecision: (action: DecisionAction) => void;
  onConfirmDecision: () => void;
  onCancelDecision: () => void;
  isPending: boolean;
  className?: string;
}

const STAGE_CARD: Record<'done' | 'current' | 'upcoming', string> = {
  done: 'rounded-warm border border-light-outline-variant bg-light-surface-container-low p-gutter-md dark:border-dark-outline-variant dark:bg-dark-surface-container-low',
  current:
    'rounded-warm border-2 border-light-primary bg-light-surface-container p-gutter-md dark:border-dark-primary dark:bg-dark-surface-container',
  upcoming:
    'rounded-warm border border-light-outline-variant bg-light-surface-container-low p-gutter-md dark:border-dark-outline-variant dark:bg-dark-surface-container-low',
};

const STAGE_TONE: Record<'done' | 'current' | 'upcoming', string> = {
  done: 'text-light-success dark:text-dark-success',
  current: 'text-light-primary dark:text-dark-primary',
  upcoming: 'text-light-on-surface-variant dark:text-dark-on-surface-variant',
};

interface SummaryRow {
  label: string;
  value: ReactNode;
}

/** Per-family detail rows, built from the stored record only. */
function summaryRows(item: ApprovalItem): SummaryRow[] {
  const lineCount = (
    <bdi dir="ltr" className="font-warm-mono text-warm-mono-sm tabular-nums">
      {fmtNum(item.lines.length)}
    </bdi>
  );

  if (item.kind === 'requisition') {
    const req = item.record;
    return [
      { label: 'القسم', value: req.department?.trim() || 'غير محدد' },
      { label: 'مقدم الطلب', value: req.requestedBy?.trim() || '—' },
      { label: 'عدد البنود', value: lineCount },
      {
        label: 'تاريخ الطلب',
        value: <WarmDate value={req.createdAt} fallback="—" />,
      },
      { label: 'الإجمالي التقديري', value: <Money value={item.amount} size="sm" /> },
    ];
  }

  const po = item.record;
  return [
    { label: 'المورد', value: item.supplierName ?? 'غير محدد' },
    { label: 'عدد البنود', value: lineCount },
    { label: 'الإجمالي الفرعي', value: <Money value={po.subtotal} size="sm" /> },
    { label: 'الضريبة', value: <Money value={po.tax} size="sm" /> },
    {
      label: 'التسليم المتوقع',
      value: <WarmDate value={po.expectedDelivery} fallback="غير محدد" />,
    },
  ];
}

function impactText(item: ApprovalItem): string {
  return item.kind === 'requisition'
    ? 'المبلغ تقديري، ويُثبَّت عند تحويل الطلب المعتمد إلى أمر شراء.'
    : 'الاعتماد يلتزم بهذا المبلغ ويسمح بإرسال الأمر إلى المورد.';
}

/**
 * Inspector for the selected request: lifecycle stepper, real summary figures,
 * document lines, decision notes and the decision actions.
 *
 * The actions are DISABLED (with the reason spelled out) when this user cannot
 * take them. The service re-checks everything on execution, so this is purely
 * an affordance layer.
 */
export function ApprovalInspector({
  item,
  permissions,
  notes,
  onNotesChange,
  notesError,
  actionError,
  pendingDecision,
  onRequestDecision,
  onConfirmDecision,
  onCancelDecision,
  isPending,
  className = '',
}: ApprovalInspectorProps) {
  if (!item) {
    return (
      <section
        aria-labelledby="approval-inspector-heading"
        className={`flex min-h-[240px] flex-col items-center justify-center gap-gutter-sm rounded-warm-md border border-dashed border-light-outline-variant bg-light-surface-container-lowest p-section text-center dark:border-dark-outline-variant dark:bg-dark-surface-container-low ${className}`}
      >
        <h2
          id="approval-inspector-heading"
          className="font-warm-headline text-warm-headline-sm text-light-on-surface dark:text-dark-on-surface"
        >
          لوحة القرار
        </h2>
        <p className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
          اختر طلباً من القائمة لعرض تفاصيله ودورة حياته وقراره.
        </p>
      </section>
    );
  }

  const approveReason = approvalBlockReason(item, permissions);
  const destructiveReason = destructiveBlockReason(item, permissions);
  const canAct = approveReason === null || destructiveReason === null;
  // One paragraph per distinct refusal, so a button is never described by an
  // element that does not exist and the same sentence is not printed twice.
  const uniqueReasons = [...new Set([approveReason, destructiveReason].filter((reason): reason is string => reason !== null))];
  const rows = summaryRows(item);
  const isRequisition = item.kind === 'requisition';

  return (
    <section
      aria-labelledby="approval-inspector-heading"
      className={`flex flex-col gap-gutter-xl rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest p-gutter-xl dark:border-dark-outline-variant dark:bg-dark-surface-container-low ${className}`}
    >
      <header className="flex flex-wrap items-center justify-between gap-gutter-md border-b border-light-outline-variant pb-gutter-lg dark:border-dark-outline-variant">
        <div className="min-w-0">
          <DocNumber className="text-light-primary dark:text-dark-primary">{item.number}</DocNumber>
          <h2
            id="approval-inspector-heading"
            className="font-warm-headline text-warm-headline-md text-light-on-surface dark:text-dark-on-surface"
          >
            {item.title}
          </h2>
          <p className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
            {item.kindLabel} • {item.meta}
          </p>
        </div>
        {canAct ? (
          <span className="inline-flex items-center gap-gutter-xs rounded-full bg-light-warning-container px-gutter-md py-gutter-xs font-warm-label text-warm-label-md text-light-on-warning-container dark:bg-dark-warning-container dark:text-dark-on-warning-container">
            <StageIcon state="current" />
            دورك في الاعتماد
          </span>
        ) : (
          <span className="inline-flex items-center gap-gutter-xs rounded-full bg-light-surface-container-high px-gutter-md py-gutter-xs font-warm-label text-warm-label-md text-light-on-surface-variant dark:bg-dark-surface-container-high dark:text-dark-on-surface-variant">
            <LockIcon />
            قراءة فقط
          </span>
        )}
      </header>

      {/* Lifecycle stepper */}
      <ol
        aria-label="دورة حياة الطلب"
        className="grid grid-cols-1 gap-gutter-md sm:grid-cols-2 lg:grid-cols-4"
      >
        {item.stages.map((stage, index) => (
          <li key={stage.key} className={STAGE_CARD[stage.state]}>
            <div
              className={`mb-gutter-xs flex items-start gap-gutter-xs font-warm-label text-warm-label-sm ${STAGE_TONE[stage.state]}`}
            >
              <span className="mt-0.5 shrink-0">
                <StageIcon state={stage.state} />
              </span>
              <span>
                {`${fmtNum(index + 1)}. ${stage.label}`}
                {stage.state === 'current' ? ' (الحالية)' : ''}
              </span>
            </div>
            {stage.actor ? (
              <p className="font-warm-body text-warm-body-sm text-light-on-surface dark:text-dark-on-surface">
                {stage.actor}
              </p>
            ) : null}
            {stage.at ? (
              <WarmDate
                value={stage.at}
                className="text-light-on-surface-variant dark:text-dark-on-surface-variant"
              />
            ) : null}
            {stage.note ? (
              <p className="font-warm-label text-warm-label-sm text-light-warning dark:text-dark-warning">
                {stage.note}
              </p>
            ) : null}
          </li>
        ))}
      </ol>

      {/* Summary / impact */}
      <div className="flex flex-col gap-gutter-md">
        <div className="flex flex-wrap items-center justify-between gap-gutter-md rounded-warm border border-light-outline-variant bg-light-surface-container-low p-gutter-lg dark:border-dark-outline-variant dark:bg-dark-surface-container">
          <div className="min-w-0">
            <p className="font-warm-label text-warm-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              ملخص الطلب والأثر المالي
            </p>
            <p className="font-warm-body text-warm-body-md text-light-on-surface dark:text-dark-on-surface">
              {impactText(item)}
            </p>
          </div>
          <Money
            value={item.amount}
            size="lg"
            className="text-light-primary dark:text-dark-primary"
          />
        </div>
        <dl className="grid grid-cols-1 gap-gutter-sm sm:grid-cols-2">
          {rows.map((row) => (
            <div
              key={row.label}
              className="flex items-center justify-between gap-gutter-sm rounded-warm border border-light-outline-variant px-gutter-md py-gutter-sm dark:border-dark-outline-variant"
            >
              <dt className="font-warm-label text-warm-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                {row.label}
              </dt>
              <dd className="min-w-0 truncate font-warm-body text-warm-body-sm text-light-on-surface dark:text-dark-on-surface">
                {row.value}
              </dd>
            </div>
          ))}
        </dl>
      </div>

      {/* Document lines */}
      {item.lines.length > 0 ? (
        <section aria-labelledby="approval-lines-heading" className="flex flex-col gap-gutter-xs">
          <h3
            id="approval-lines-heading"
            className="font-warm-label text-warm-label-md text-light-on-surface dark:text-dark-on-surface"
          >
            بنود المستند
          </h3>
          <ul className="divide-y divide-light-outline-variant overflow-hidden rounded-warm border border-light-outline-variant dark:divide-dark-outline-variant dark:border-dark-outline-variant">
            {item.lines.slice(0, 6).map((line, index) => {
              const name = line.productName || line.productCode;
              return (
                <li
                  key={`${line.productId}-${index}`}
                  className="flex flex-wrap items-center justify-between gap-gutter-sm px-gutter-md py-gutter-sm"
                >
                  <span
                    className="min-w-0 truncate font-warm-body text-warm-body-sm text-light-on-surface dark:text-dark-on-surface"
                    title={name}
                  >
                    {name}
                  </span>
                  <span className="flex shrink-0 items-center gap-gutter-sm">
                    <span className="font-warm-mono text-warm-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                      <bdi dir="ltr">× {fmtNum(line.quantity)}</bdi> {line.unit}
                    </span>
                    <Money value={line.totalPrice} size="sm" />
                  </span>
                </li>
              );
            })}
          </ul>
          {item.lines.length > 6 ? (
            <p className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              + {fmtNum(item.lines.length - 6)} بند إضافي في المستند الأصلي.
            </p>
          ) : null}
        </section>
      ) : null}

      {/* Decision notes */}
      <div className="flex flex-col gap-gutter-xs">
        <label
          htmlFor="approval-notes"
          className="font-warm-label text-warm-label-md text-light-on-surface dark:text-dark-on-surface"
        >
          ملاحظات القرار{' '}
          {isRequisition ? (
            <span className="text-light-error dark:text-dark-error">(إلزامية عند الرفض)</span>
          ) : (
            <span className="text-light-on-surface-variant dark:text-dark-on-surface-variant">
              (اختيارية)
            </span>
          )}
        </label>
        <textarea
          id="approval-notes"
          rows={3}
          value={notes}
          onChange={(event) => onNotesChange(event.target.value)}
          aria-invalid={notesError ? true : undefined}
          aria-describedby="approval-notes-hint"
          placeholder="أضف توجيهاتك للمشتريات أو المالية..."
          className="w-full rounded-warm border border-light-outline-variant bg-light-surface-container-lowest p-gutter-md font-warm-body text-warm-body-md text-light-on-surface transition-colors placeholder:text-light-on-surface-variant/70 focus:border-light-primary focus:outline-none focus:ring-2 focus:ring-light-primary/20 dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface dark:placeholder:text-dark-on-surface-variant/70 dark:focus:border-dark-primary dark:focus:ring-dark-primary/20"
        />
        <p
          id="approval-notes-hint"
          className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant"
        >
          تُحفظ الملاحظات مع رفض طلب الشراء فقط؛ ولا تُرسل مع الاعتماد أو إلغاء أمر الشراء.
        </p>
        {notesError ? (
          <p role="alert" className="font-warm-body text-warm-body-sm text-light-error dark:text-dark-error">
            {notesError}
          </p>
        ) : null}
      </div>

      {uniqueReasons.length > 0 ? (
        <div
          id="approval-block-reasons"
          className="flex flex-col gap-gutter-xs rounded-warm border border-light-outline-variant bg-light-surface-container-low p-gutter-md font-warm-body text-warm-body-sm text-light-on-surface-variant dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface-variant"
        >
          {uniqueReasons.map((reason) => (
            <p key={reason}>{reason}</p>
          ))}
        </div>
      ) : null}

      {actionError ? (
        <p
          role="alert"
          aria-live="polite"
          className="rounded-warm border border-light-error/30 bg-light-error-container p-gutter-md font-warm-body text-warm-body-sm text-light-on-error-container dark:border-dark-error/30 dark:bg-dark-error-container dark:text-dark-on-error-container"
        >
          {actionError}
        </p>
      ) : null}

      {pendingDecision ? (
        <div
          role="group"
          aria-label="تأكيد القرار"
          className="flex flex-wrap items-center justify-between gap-gutter-md rounded-warm border border-light-primary/40 bg-light-surface-container-low p-gutter-md dark:border-dark-primary/40 dark:bg-dark-surface-container"
        >
          <p className="font-warm-body text-warm-body-sm text-light-on-surface dark:text-dark-on-surface">
            {pendingDecision === 'approve'
              ? `تأكيد اعتماد ${item.number}؟`
              : isRequisition
                ? `تأكيد رفض ${item.number}؟ سيُعاد الطلب لمقدمه مع سبب الرفض.`
                : `تأكيد إلغاء أمر الشراء ${item.number}؟ لا يمكن التراجع.`}
          </p>
          <div className="flex flex-wrap items-center gap-gutter-sm">
            <button
              type="button"
              onClick={onConfirmDecision}
              disabled={isPending}
              className="inline-flex min-h-[44px] items-center justify-center gap-gutter-xs rounded-warm bg-light-primary px-gutter-lg font-warm-label text-warm-label-lg text-light-on-primary transition-colors hover:bg-light-primary-container hover:text-light-on-primary-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary/40 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-dark-primary dark:text-dark-on-primary dark:hover:bg-dark-primary-container dark:hover:text-dark-on-primary-container dark:focus-visible:ring-dark-primary/40"
            >
              {isPending ? 'جارٍ التنفيذ…' : 'تأكيد'}
            </button>
            <button
              type="button"
              onClick={onCancelDecision}
              disabled={isPending}
              className="inline-flex min-h-[44px] items-center justify-center rounded-warm border border-light-outline-variant px-gutter-lg font-warm-label text-warm-label-lg text-light-on-surface transition-colors hover:bg-light-surface-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary/40 disabled:opacity-50 dark:border-dark-outline-variant dark:text-dark-on-surface dark:hover:bg-dark-surface-container dark:focus-visible:ring-dark-primary/40"
            >
              تراجع
            </button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap items-center justify-end gap-gutter-md">
          <button
            type="button"
            onClick={() => onRequestDecision('reject')}
            disabled={destructiveReason !== null || isPending}
            aria-describedby={destructiveReason ? 'approval-block-reasons' : undefined}
            title={destructiveReason ?? undefined}
            className="inline-flex min-h-[44px] items-center justify-center gap-gutter-xs rounded-warm border border-light-error px-gutter-lg font-warm-label text-warm-label-lg text-light-error transition-colors hover:bg-light-error-container hover:text-light-on-error-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-error/40 disabled:cursor-not-allowed disabled:opacity-50 dark:border-dark-error dark:text-dark-error dark:hover:bg-dark-error-container dark:hover:text-dark-on-error-container dark:focus-visible:ring-dark-error/40"
          >
            <CloseIcon />
            {isRequisition ? 'رفض وإرجاع للمشتريات' : 'إلغاء أمر الشراء'}
          </button>
          <button
            type="button"
            onClick={() => onRequestDecision('approve')}
            disabled={approveReason !== null || isPending}
            aria-describedby={approveReason ? 'approval-block-reasons' : undefined}
            title={approveReason ?? undefined}
            className="inline-flex min-h-[44px] items-center justify-center gap-gutter-xs rounded-warm bg-light-primary px-gutter-xl font-warm-label text-warm-label-lg text-light-on-primary transition-colors hover:bg-light-primary-container hover:text-light-on-primary-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary/40 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-dark-primary dark:text-dark-on-primary dark:hover:bg-dark-primary-container dark:hover:text-dark-on-primary-container dark:focus-visible:ring-dark-primary/40"
          >
            <CheckIcon />
            اعتماد وترحيل
          </button>
        </div>
      )}
    </section>
  );
}
