/**
 * Modal depth stack.
 *
 * Every dialog in the app registers its own `keydown` listener on `document`.
 * That breaks as soon as dialogs nest, which is common: 23 pages render a
 * `ConfirmDialog` on top of an open `FormDialog` (e.g. `BomRevisionsDialog`
 * opens a confirm over its edit form). Two live listeners then both see one
 * Escape press and BOTH close, so dismissing "اعتماد المراجعة" also tears down
 * the parent dialog and discards the in-progress form — data loss by keyboard.
 *
 * A second failure came from the focus trap: `FormDialog`'s trap queried only
 * its own node, so when a confirm was open above it, `document.activeElement`
 * was in the other portal, matched neither the first nor the last tabbable
 * element, and no `preventDefault` happened — Tab escaped into the page behind
 * the modal stack while a destructive confirm awaited input.
 *
 * A third, quieter one: nothing locked `document.body`, so the wheel scrolled
 * the page underneath any open dialog and the backdrop appeared to drift.
 *
 * This module gives dialogs a single shared notion of "who is on top":
 *   - `pushModal` / `popModal` maintain the stack;
 *   - `isTopModal(id)` is the gate for Escape and for the focus trap;
 *   - the body scroll lock is reference-counted across the whole stack.
 */
const stack: symbol[] = [];

let lockCount = 0;
let savedBodyOverflow: string | null = null;

/** Unique identity for one open dialog instance. */
export type ModalId = symbol;

export function createModalId(): ModalId {
  return Symbol('modal');
}

export function pushModal(id: ModalId): void {
  stack.push(id);

  if (lockCount === 0) {
    savedBodyOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
  }
  lockCount += 1;
}

export function popModal(id: ModalId): void {
  const index = stack.lastIndexOf(id);
  if (index !== -1) stack.splice(index, 1);

  lockCount = Math.max(0, lockCount - 1);
  if (lockCount === 0) {
    document.body.style.overflow = savedBodyOverflow ?? '';
    savedBodyOverflow = null;
  }
}

/**
 * True when `id` is the topmost open dialog. A non-modal dialog (one that never
 * pushed itself) always returns true, so a dialog that opts out of the stack is
 * not accidentally frozen.
 */
export function isTopModal(id: ModalId | null): boolean {
  if (id === null) return true;
  if (!stack.includes(id)) return true;
  return stack[stack.length - 1] === id;
}

/**
 * True while ANY dialog is open. Used by global affordances that must stay out
 * of a modal's way: the route-focus manager (a dialog owns focus) and the `?`
 * shortcut (it belongs to the page, not to the dialog on top of it).
 */
export function hasOpenModal(): boolean {
  return stack.length > 0;
}

/** Test seam. */
export function __resetModalStack(): void {
  stack.length = 0;
  lockCount = 0;
  if (savedBodyOverflow !== null) {
    document.body.style.overflow = savedBodyOverflow;
    savedBodyOverflow = null;
  }
}
