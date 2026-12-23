import { useEffect, useId, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { pushModal, popModal, isTopModal, createModalId, type ModalId } from '../../lib/modalStack';
import { StatusBadge } from '../data-display/StatusBadge';

interface DetailField {
  label: string;
  value: ReactNode;
  /**
   * Render on its own full-width row. Long content (line tables, notes,
   * document chains) is unreadable in the narrow value column of the
   * label/value pair that short scalars use.
   */
  wide?: boolean;
  /**
   * Optional group heading. Consecutive fields sharing a section render under
   * one heading, so a long record (an invoice carries ~20 fields) reads as
   * blocks instead of one flat list. Absent = an ungrouped block.
   */
  section?: string;
}

interface DetailFieldGroup {
  section?: string;
  fields: DetailField[];
}

/** Consecutive fields with the same section, preserving caller order. */
function groupFields(fields: DetailField[]): DetailFieldGroup[] {
  const groups: DetailFieldGroup[] = [];
  for (const field of fields) {
    const last = groups[groups.length - 1];
    if (last && last.section === field.section) last.fields.push(field);
    else groups.push({ section: field.section, fields: [field] });
  }
  return groups;
}

/**
 * One row.
 *
 * A scalar is a label/value PAIR with a fixed label column, so five short
 * fields no longer occupy ten stacked lines. `wide` fields stack because their
 * content (a line-item table, a document chain) needs the whole width.
 */
function FieldRow({ field }: { field: DetailField }) {
  return (
    <div
      className={
        field.wide
          ? 'flex flex-col gap-1.5 py-3 first:pt-0 last:pb-0'
          : 'grid grid-cols-1 gap-1 py-3 first:pt-0 last:pb-0 sm:grid-cols-[minmax(6.5rem,auto)_minmax(0,1fr)] sm:items-baseline sm:gap-4'
      }
    >
      <dt className="font-warm-label text-warm-label-md text-light-on-surface-variant dark:text-dark-on-surface-variant">{field.label}</dt>
      <dd className="min-w-0 break-words font-warm-body text-warm-body-md text-light-on-surface dark:text-dark-on-surface">{field.value}</dd>
    </div>
  );
}

interface DetailsDrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  fields: DetailField[];
}

export function DetailsDrawer({ open, onOpenChange, title, fields }: DetailsDrawerProps) {
  const uid = useId();
  const titleId = `drawer-title-${uid}`;
  const closeRef = useRef<HTMLButtonElement>(null);
  // Focus-trap anchor: the panel element the Tab cycle is computed from.
  const panelRef = useRef<HTMLDivElement>(null);
  // `onOpenChange` is a new arrow function on nearly every render (pages pass
  // inline handlers), so it is mirrored into a ref and the keydown effect
  // depends on `[open]` only. Otherwise the listener was torn down and
  // re-bound on every unrelated state change, and `previouslyFocused` was
  // captured from whatever happened to be focused mid-sequence.
  const closeHandlerRef = useRef(onOpenChange);
  useEffect(() => {
    closeHandlerRef.current = onOpenChange;
  });

  useEffect(() => {
    if (!open) return;
    // The modal stack (see `src/lib/modalStack.ts`) exists because every dialog
    // registers its OWN document-level keydown listener. This drawer used to
    // register one without ever pushing itself onto the stack, so a
    // `ConfirmDialog` opened on top of it (10 pages render the drawer, and
    // several of those open a confirm from a row action inside it) saw the
    // SAME Escape press and both layers closed at once — the drawer and the
    // in-progress form state behind the confirm were both discarded. That is
    // the data-loss class `modalStack` was written to prevent, and this drawer
    // was the one shared dialog that had opted out of it.
    //
    // `pushModal` also brings the reference-counted body scroll lock, so the
    // page no longer scrolls underneath an open drawer.
    const id: ModalId = createModalId();
    pushModal(id);
    const previouslyFocused = document.activeElement as HTMLElement | null;

    const handleKeyDown = (e: KeyboardEvent) => {
      // Only the topmost modal reacts — mirrors ConfirmDialog.tsx and
      // FormDialog.tsx exactly.
      if (!isTopModal(id)) return;
      if (e.key === 'Escape') {
        closeHandlerRef.current(false);
        return;
      }
      // Tab cycle. The drawer declared `aria-modal="true"`, which hides the page
      // behind it from assistive tech, yet nothing kept Tab inside the panel, so
      // focus walked out into the very page the drawer had just hidden. Mirrors
      // the trap in FormDialog.tsx (which handles Escape above and returns).
      if (e.key !== 'Tab') return;
      const node = panelRef.current;
      if (!node) return;
      const items = Array.from(
        node.querySelectorAll<HTMLElement>(
          'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])',
        ),
      ).filter((el) => !el.hasAttribute('disabled'));
      if (items.length === 0) return;
      const first = items[0];
      const last = items[items.length - 1];
      if (!first || !last) return;
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', handleKeyDown);

    // Initial focus. The drawer announced `role="dialog" aria-modal="true"` but
    // never moved focus into itself, so a keyboard user stayed on the page
    // behind an "inert" overlay and the first Tab landed in page content. The
    // close button is the safest landing spot: it is the only control that can
    // dismiss the panel from the keyboard without reading the whole field list.
    const timer = setTimeout(() => {
      if (isTopModal(id)) closeRef.current?.focus();
    }, 0);

    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      clearTimeout(timer);
      popModal(id);
      previouslyFocused?.focus?.();
    };
  }, [open]);

  if (!open) return null;

  return createPortal(
    <div className="fixed inset-0 z-50 flex justify-end">
      <div className="fixed inset-0 bg-black/60 backdrop-blur-sm" onClick={() => onOpenChange(false)} aria-hidden="true" />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        // `border-s`, not `border-l`. The parent uses `justify-end`, which in
        // this RTL app resolves to the LEFT, so the drawer sits at the left edge
        // and the side facing the backdrop is its logical START (right). A
        // physical `border-l` drew the divider on the window edge instead, so
        // the panel looked detached with a line at the far side of the screen.
        //
        // `h-full` without `max-h-[85dvh]`: the cap left a 15%-height strip of
        // un-dismissable backdrop below the drawer. The body already scrolls
        // (`min-h-0 flex-1 overflow-y-auto`), so full height is safe.
        //
        // `max-w-[92vw] md:max-w-md`, not `max-w-md`: at 320px `max-w-md`
        // (448px) clamped to `w-full`, so the drawer covered 100% of the width
        // and left NO strip of backdrop to tap as a dismissal affordance. 92vw
        // keeps an 8%-width strip visible at every phone width while leaving
        // the desktop width unchanged.
        className="relative z-50 flex h-full w-full max-w-[92vw] flex-col border-s border-light-outline-variant bg-light-surface-container-lowest font-warm-body text-light-on-surface shadow-xl dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface md:max-w-md"
      >
        <div className="flex h-14 shrink-0 items-center justify-between gap-3 border-b border-light-outline-variant bg-light-surface-container-low px-6 dark:border-dark-outline-variant dark:bg-dark-surface-container-high">
          {/* `min-w-0` + `truncate` + `title`, and `shrink-0` on the close
              button. The heading had no width constraint while the button is a
              fixed 32px box, so a long title pushed the ONLY keyboard
              dismissal control off the panel edge. `DocumentsPage.tsx` passes a
              40+ character raw filename here. The `title` attribute keeps the
              full identity recoverable on hover now that it is ellipsised. */}
          <h2 id={titleId} title={title} className="min-w-0 flex-1 truncate font-warm-headline text-warm-title-lg text-light-on-surface dark:text-dark-on-surface">
            {title}
          </h2>
          <button
            ref={closeRef}
            onClick={() => onOpenChange(false)}
            className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-warm text-light-on-surface-variant transition-colors hover:bg-light-surface-container hover:text-light-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:text-dark-on-surface-variant dark:hover:bg-dark-surface-container-high dark:hover:text-dark-primary dark:focus-visible:ring-dark-primary"
            aria-label="إغلاق"
          >
            <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <line x1="18" y1="6" x2="6" y2="18" />
              <line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto p-6">
          <div className="flex flex-col gap-5">
            {groupFields(fields).map((group, index) => (
              <section
                key={`${group.section ?? 'details'}-${index}`}
                aria-label={group.section}
              >
                {group.section && (
                  <h3 className="mb-1.5 font-warm-headline text-warm-title-sm text-light-on-surface dark:text-dark-on-surface">
                    {group.section}
                  </h3>
                )}
                <dl className="divide-y divide-light-outline-variant/70 dark:divide-dark-outline-variant/70">
                  {group.fields.map((field) => (
                    <FieldRow key={field.label} field={field} />
                  ))}
                </dl>
              </section>
            ))}
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}

export { StatusBadge };
export type { DetailField };
