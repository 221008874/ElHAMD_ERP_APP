import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';

/**
 * Audit trail + linked documents panel for the purchase-order detail page.
 *
 * Presentational only: the page resolves every user name, warehouse, status
 * label and date from the real record, so this component never invents a
 * value. The mockup (screens/purchase-order-detail/PurchaseOrderDetail.html)
 * shows a "سجل التدقيق والمستندات المرتبطة" aside; this is that aside, with the
 * placeholder rows replaced by the PO's actual lifecycle events.
 */

export type TrailTone = 'done' | 'pending' | 'warning' | 'error';

export interface AuditTrailEvent {
  id: string;
  /** Arabic action label, e.g. "اعتماد أمر الشراء". */
  title: string;
  /** Document number the event belongs to (PO / GR / PR). */
  docNumber?: string;
  /** Resolved person name, never a raw uid. */
  actor?: string;
  /** Already formatted date/time (or a hint line when there is no date). */
  at?: string;
  /** Free supporting line (e.g. expected delivery, cancel reason). */
  subtitle?: string;
  tone: TrailTone;
}

export type DocumentTone = 'success' | 'warning' | 'error' | 'info' | 'neutral';

export interface RelatedDocument {
  id: string;
  /** Document kind, e.g. "استلام بضائع". */
  label: string;
  /** Real document number, rendered in a LTR isolate. */
  number: string;
  statusLabel?: string;
  statusTone?: DocumentTone;
  /** Extra context (warehouse, balance, date). */
  meta?: string;
  /** List page to open, since no per-document route exists for these. */
  to: string;
}

const TONE_ICON: Record<TrailTone, ReactNode> = {
  done: (
    <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="10" />
      <path d="m9 12 2 2 4-4" />
    </svg>
  ),
  pending: (
    <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="10" />
      <path d="M12 6v6l4 2" />
    </svg>
  ),
  warning: (
    <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z" />
      <path d="M12 9v4" />
      <path d="M12 17h.01" />
    </svg>
  ),
  error: (
    <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="10" />
      <path d="m15 9-6 6" />
      <path d="m9 9 6 6" />
    </svg>
  ),
};

const TONE_ICON_CLASS: Record<TrailTone, string> = {
  done: 'text-light-success dark:text-dark-success',
  pending: 'text-light-warning dark:text-dark-warning',
  warning: 'text-light-warning dark:text-dark-warning',
  error: 'text-light-error dark:text-dark-error',
};

const DOC_TONE_CLASS: Record<DocumentTone, string> = {
  success: 'bg-light-success-container text-light-on-success-container dark:bg-dark-success-container dark:text-dark-on-success-container',
  warning: 'bg-light-warning-container text-light-on-warning-container dark:bg-dark-warning-container dark:text-dark-on-warning-container',
  error: 'bg-light-error-container text-light-on-error-container dark:bg-dark-error-container dark:text-dark-on-error-container',
  info: 'bg-light-info-container text-light-on-info-container dark:bg-dark-info-container dark:text-dark-on-info-container',
  neutral: 'bg-light-surface-container text-light-on-surface-variant dark:bg-dark-surface-container-high dark:text-dark-on-surface-variant',
};

const CARD_CLASS =
  'rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest dark:border-dark-outline-variant dark:bg-dark-surface-container-low';

export function PurchaseOrderDocumentTrail({
  events,
  documents,
}: {
  events: AuditTrailEvent[];
  documents: RelatedDocument[];
}) {
  return (
    <aside className={`${CARD_CLASS} flex flex-col gap-gutter-lg p-gutter-lg xl:col-span-4`}>
      <section aria-labelledby="po-trail-heading" className="flex flex-col gap-gutter-md">
        <h2 id="po-trail-heading" className="font-warm-headline text-warm-headline-sm text-light-on-surface dark:text-dark-on-surface">
          سجل التدقيق
        </h2>
        {events.length === 0 ? (
          <p className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
            لا توجد حركات مسجلة على أمر الشراء بعد.
          </p>
        ) : (
          <ol className="flex flex-col gap-gutter-md">
            {events.map((event) => (
              <li key={event.id} className="flex items-start gap-gutter-sm">
                <span className={`mt-[2px] shrink-0 ${TONE_ICON_CLASS[event.tone]}`}>{TONE_ICON[event.tone]}</span>
                <div className="min-w-0">
                  <div className="font-warm-title text-warm-title-sm text-light-on-surface dark:text-dark-on-surface">
                    {event.title}
                    {event.docNumber ? (
                      <>
                        {' '}
                        <bdi dir="ltr" className="font-warm-mono text-warm-mono-sm tabular-nums">
                          {event.docNumber}
                        </bdi>
                      </>
                    ) : null}
                  </div>
                  {event.actor || event.at ? (
                    <div className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                      {event.actor ? <span>{event.actor}</span> : null}
                      {event.actor && event.at ? ' • ' : null}
                      {event.at ? <span className="tabular-nums">{event.at}</span> : null}
                    </div>
                  ) : null}
                  {event.subtitle ? (
                    <div className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                      {event.subtitle}
                    </div>
                  ) : null}
                </div>
              </li>
            ))}
          </ol>
        )}
      </section>

      <section
        aria-labelledby="po-related-heading"
        className="flex flex-col gap-gutter-md border-t border-light-outline-variant pt-gutter-lg dark:border-dark-outline-variant"
      >
        <h2 id="po-related-heading" className="font-warm-headline text-warm-headline-sm text-light-on-surface dark:text-dark-on-surface">
          المستندات المرتبطة
        </h2>
        {documents.length === 0 ? (
          <p className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
            لا توجد مستندات مرتبطة بأمر الشراء هذا.
          </p>
        ) : (
          <ul className="flex flex-col gap-gutter-sm">
            {documents.map((doc) => (
              <li key={doc.id}>
                <Link
                  to={doc.to}
                  className="flex items-start justify-between gap-gutter-sm rounded-warm border border-light-outline-variant px-gutter-sm py-gutter-sm transition-colors hover:bg-light-surface-container focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary/40 dark:border-dark-outline-variant dark:hover:bg-dark-surface-container-high dark:focus-visible:ring-dark-primary/40"
                >
                  <span className="min-w-0">
                    <span className="block truncate font-warm-title text-warm-title-sm text-light-on-surface dark:text-dark-on-surface">
                      {doc.label}
                    </span>
                    <span className="block truncate font-warm-mono text-warm-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                      <bdi dir="ltr">{doc.number}</bdi>
                    </span>
                    {doc.meta ? (
                      <span className="block truncate font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                        {doc.meta}
                      </span>
                    ) : null}
                  </span>
                  {doc.statusLabel ? (
                    <span
                      className={`shrink-0 rounded-full px-2 py-0.5 font-warm-label text-warm-label-sm whitespace-nowrap ${
                        DOC_TONE_CLASS[doc.statusTone ?? 'neutral']
                      }`}
                    >
                      {doc.statusLabel}
                    </span>
                  ) : null}
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>
    </aside>
  );
}
