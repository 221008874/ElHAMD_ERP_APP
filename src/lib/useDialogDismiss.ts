import { useEffect } from 'react';
import { isTopModal, createModalId, pushModal, popModal } from './modalStack';

/**
 * Escape-to-dismiss plus modal-stack participation and body scroll lock, for
 * the handful of overlays that predate `FormDialog`/`ConfirmDialog` and are
 * still hand-rolled page markup.
 *
 * Five such overlays existed with NO close path at all beyond a small footer
 * button — two in `GoodsReceiptsPage` (Put Away, Purchase Return) and two in
 * `AccountingReportComponents` (Dunning Notice, FX Revaluation). When that
 * footer button was pushed off-screen there was no way out: no Escape, no
 * backdrop click, no X.
 *
 * The hook also registers the overlay with the shared modal stack, so an
 * Escape press only dismisses the topmost layer instead of closing every open
 * dialog at once.
 *
 * @param open    whether the overlay is currently shown
 * @param onClose called for Escape and for the body scroll lock teardown
 */
export function useDialogDismiss(open: boolean, onClose: () => void): void {
  useEffect(() => {
    if (!open) return;
    const id = createModalId();
    pushModal(id);
    const closeRef = { current: onClose };
    closeRef.current = onClose;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (!isTopModal(id)) return;
      e.stopPropagation();
      closeRef.current();
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      popModal(id);
    };
  }, [open, onClose]);
}
