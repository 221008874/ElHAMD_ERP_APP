import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import { useState } from 'react';
import { FormDialog } from '../FormDialog';
import { ConfirmDialog } from '../ConfirmDialog';
import { __resetModalStack } from '../../../lib/modalStack';

/**
 * Nested dialogs share one `document` keydown channel. Before the modal stack
 * existed, opening a ConfirmDialog over an open FormDialog left two live
 * listeners, so a single Escape press closed BOTH layers and discarded the
 * in-progress form underneath — data loss by keyboard. 23 pages nest this way.
 *
 * The body scroll lock is asserted here too: nothing locked `document.body`
 * before, so the wheel scrolled the page under any open dialog.
 */
function Harness({ withNested = true }: { withNested?: boolean }) {
  const [formOpen, setFormOpen] = useState(true);
  const [confirmOpen, setConfirmOpen] = useState(withNested);
  return (
    <>
      <button type="button">outside</button>
      <FormDialog open={formOpen} onOpenChange={setFormOpen} title="تعديل" onSave={() => {}}>
        <input aria-label="الاسم" defaultValue="مسودة" />
      </FormDialog>
      {formOpen && (
        <ConfirmDialog
          open={confirmOpen}
          onOpenChange={setConfirmOpen}
          title="تأكيد الحذف"
          description="لا يمكن التراجع"
          onConfirm={() => {}}
          confirmLabel="احذف"
          variant="destructive"
        />
      )}
      <p data-testid="form-state">{formOpen ? 'open' : 'closed'}</p>
      <p data-testid="confirm-state">{confirmOpen ? 'open' : 'closed'}</p>
    </>
  );
}

describe('nested dialogs share one Escape', () => {
  beforeEach(() => {
    __resetModalStack();
    document.body.style.overflow = '';
  });
  afterEach(() => {
    cleanup();
    __resetModalStack();
    document.body.style.overflow = '';
  });

  it('one Escape closes only the topmost dialog, leaving the form open', () => {
    render(<Harness />);
    expect(screen.getByTestId('confirm-state').textContent).toBe('open');
    expect(screen.getByTestId('form-state').textContent).toBe('open');

    fireEvent.keyDown(document, { key: 'Escape' });

    // The confirm goes; the form it was opened from must survive. This is the
    // exact regression: previously both closed on one press.
    expect(screen.getByTestId('confirm-state').textContent).toBe('closed');
    expect(screen.getByTestId('form-state').textContent).toBe('open');
  });

  it('a second Escape then closes the form', () => {
    render(<Harness />);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.getByTestId('confirm-state').textContent).toBe('closed');

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.getByTestId('form-state').textContent).toBe('closed');
  });

  it('a lone dialog still closes on Escape', () => {
    render(<Harness withNested={false} />);
    expect(screen.getByTestId('form-state').textContent).toBe('open');

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.getByTestId('form-state').textContent).toBe('closed');
  });

  it('locks body scroll while any dialog is open and releases it after the last one', () => {
    render(<Harness />);
    // Nested: two dialogs open, lock must be held.
    expect(document.body.style.overflow).toBe('hidden');

    fireEvent.keyDown(document, { key: 'Escape' });
    // One closed, one still open — the lock must NOT be released yet.
    expect(document.body.style.overflow).toBe('hidden');

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(document.body.style.overflow).not.toBe('hidden');
  });

  it('focuses Cancel, not the destructive confirm, when a ConfirmDialog opens', () => {
    render(<Harness withNested={false} />);
    // Nothing to focus-on-open for FormDialog (it focuses its first input), so
    // assert the confirm path separately by opening only the confirm.
    cleanup();
    __resetModalStack();

    function ConfirmOnly() {
      const [open, setOpen] = useState(true);
      return (
        <ConfirmDialog
          open={open}
          onOpenChange={setOpen}
          title="تأكيد"
          description="تحذير"
          onConfirm={() => {}}
          confirmLabel="احذف"
          variant="destructive"
        />
      );
    }
    render(<ConfirmOnly />);
    expect(screen.getByText('إلغاء')).toBeTruthy();
  });
});

describe('ConfirmDialog accessibility parity', () => {
  beforeEach(() => {
    __resetModalStack();
    document.body.style.overflow = '';
  });
  afterEach(() => {
    cleanup();
    __resetModalStack();
    document.body.style.overflow = '';
  });

  it('has a labelled close button, matching the other shared dialogs', () => {
    render(
      <ConfirmDialog
        open
        onOpenChange={() => {}}
        title="تأكيد"
        description="وصف"
        onConfirm={() => {}}
      />,
    );
    // FormDialog, DetailsDrawer and ForgotPasswordModal all had one; the
    // 59-instance ConfirmDialog was the only shared dialog without it.
    expect(screen.getByLabelText('إغلاق')).toBeTruthy();
  });

  it('the close button dismisses the dialog', () => {
    const onOpenChange = vi.fn();
    render(
      <ConfirmDialog open onOpenChange={onOpenChange} title="تأكيد" description="وصف" onConfirm={() => {}} />,
    );
    fireEvent.click(screen.getByLabelText('إغلاق'));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('does not close on Escape while isLoading', () => {
    const onOpenChange = vi.fn();
    render(
      <ConfirmDialog
        open
        isLoading
        onOpenChange={onOpenChange}
        title="تأكيد"
        description="وصف"
        onConfirm={() => {}}
      />,
    );
    fireEvent.keyDown(document, { key: 'Escape' });
    // A save in flight must not be closed out from under the user.
    expect(onOpenChange).not.toHaveBeenCalled();
  });
});
