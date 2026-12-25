import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react';
import { axe, toHaveNoViolations } from 'jest-axe';
import { useState } from 'react';
import { DetailsDrawer } from './DetailsDrawer';
import { ConfirmDialog } from '../feedback/ConfirmDialog';
import { __resetModalStack } from '../../lib/modalStack';
import { describe, test, beforeEach, afterEach, vi } from 'vitest';
import '@testing-library/jest-dom';

expect.extend(toHaveNoViolations);

beforeEach(() => {
  cleanup();
  __resetModalStack();
  document.body.style.overflow = '';
});

afterEach(() => {
  cleanup();
  __resetModalStack();
  document.body.style.overflow = '';
});

const fields = [
  { label: 'الاسم', value: 'منتج تجريبي' },
  { label: 'الكود', value: 'P-001' },
];

function renderOpen(onOpenChange = vi.fn(), title = 'تفاصيل المنتج') {
  return render(
    <DetailsDrawer open onOpenChange={onOpenChange} title={title} fields={fields} />,
  );
}

describe('DetailsDrawer accessibility', () => {
  test('passes axe checks when open', async () => {
    renderOpen();
    const results = await axe(document.body);
    expect(results).toHaveNoViolations();
  });

  test('dialog is properly labelled', () => {
    renderOpen();
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    const labelledBy = dialog.getAttribute('aria-labelledby');
    expect(labelledBy).not.toBeNull();
    expect(document.getElementById(labelledBy as string)).toHaveTextContent('تفاصيل المنتج');
  });

  test('fields render as description list terms', () => {
    renderOpen();
    expect(screen.getByText('الاسم')).toBeInTheDocument();
    expect(screen.getByText('منتج تجريبي')).toBeInTheDocument();
  });

  test('escape closes the drawer', () => {
    const onOpenChange = vi.fn();
    renderOpen(onOpenChange);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});

/**
 * `DocumentsPage.tsx` passes a 40+ character raw filename as the drawer title.
 * The heading had no width constraint while the close button is a fixed 32px
 * box, so a long title pushed the panel's ONLY keyboard dismissal control off
 * the edge — the drawer then had no reachable close at all.
 */
describe('DetailsDrawer long title', () => {
  test('a long title is constrained and cannot push the close button off the panel', () => {
    const title = 'invoice-2026-09-29-Statement-of-Account-copy-final.pdf';
    renderOpen(vi.fn(), title);

    const heading = screen.getByRole('heading', { name: title });
    expect(heading.className).toContain('min-w-0');
    expect(heading.className).toContain('truncate');
    // `title` keeps the full identity recoverable now that it is ellipsised.
    expect(heading).toHaveAttribute('title', title);

    const close = screen.getByRole('button', { name: 'إغلاق' });
    expect(close.className).toContain('shrink-0');
  });

  test('leaves a tappable strip of backdrop at 320px', () => {
    renderOpen();
    const panel = screen.getByRole('dialog');
    // `max-w-md` (448px) clamped to `w-full` covered the entire viewport,
    // leaving nothing to tap as a dismissal affordance.
    expect(panel.className).toContain('max-w-[92vw]');
    expect(panel.className).toContain('md:max-w-md');
  });
});

/**
 * A7 regression. Every dialog in the app registers its OWN document-level
 * keydown listener; `src/lib/modalStack.ts` exists because of that. The drawer
 * was the one shared dialog that never pushed itself onto the stack, so a
 * ConfirmDialog opened from a row action inside it saw the SAME Escape press
 * and BOTH layers closed at once, discarding the drawer along with the
 * in-progress confirmation.
 */
describe('DetailsDrawer information architecture', () => {
  test('groups consecutive fields under one section heading', () => {
    render(
      <DetailsDrawer
        open
        onOpenChange={vi.fn()}
        title="تفاصيل"
        fields={[
          { section: 'الفاتورة', label: 'الرقم', value: 'INV-1' },
          { section: 'الفاتورة', label: 'المورد', value: 'مورد' },
          { section: 'المبالغ', label: 'الإجمالي', value: '100' },
        ]}
      />,
    );
    // One heading per GROUP, not per field.
    expect(screen.getAllByRole('heading', { name: 'الفاتورة' })).toHaveLength(1);
    expect(screen.getByRole('heading', { name: 'المبالغ' })).toBeInTheDocument();
  });

  test('a wide field stacks while a scalar keeps the label/value pair', () => {
    render(
      <DetailsDrawer
        open
        onOpenChange={vi.fn()}
        title="تفاصيل"
        fields={[
          { label: 'قصير', value: 'x' },
          { label: 'طويل', value: 'y', wide: true },
        ]}
      />,
    );
    expect(screen.getByText('قصير').parentElement!.className).toContain('sm:grid-cols-');
    expect(screen.getByText('طويل').parentElement!.className).not.toContain('sm:grid-cols-');
  });
});

describe('DetailsDrawer participates in the modal stack', () => {
  function StackedHarness() {
    const [drawerOpen, setDrawerOpen] = useState(true);
    const [confirmOpen, setConfirmOpen] = useState(true);
    return (
      <>
        <DetailsDrawer open={drawerOpen} onOpenChange={setDrawerOpen} title="تفاصيل المنتج" fields={fields} />
        <ConfirmDialog
          open={confirmOpen}
          onOpenChange={setConfirmOpen}
          title="تأكيد الحذف"
          description="لا يمكن التراجع"
          onConfirm={() => {}}
          confirmLabel="احذف"
          variant="destructive"
        />
        <p data-testid="drawer-state">{drawerOpen ? 'open' : 'closed'}</p>
        <p data-testid="confirm-state">{confirmOpen ? 'open' : 'closed'}</p>
      </>
    );
  }

  test('one Escape closes only the confirm, leaving the drawer open', () => {
    render(<StackedHarness />);

    fireEvent.keyDown(document, { key: 'Escape' });

    expect(screen.getByTestId('confirm-state').textContent).toBe('closed');
    // The exact regression: the drawer used to be torn down by the same press.
    expect(screen.getByTestId('drawer-state').textContent).toBe('open');
  });

  test('a second Escape then closes the drawer', () => {
    render(<StackedHarness />);

    fireEvent.keyDown(document, { key: 'Escape' });
    fireEvent.keyDown(document, { key: 'Escape' });

    expect(screen.getByTestId('drawer-state').textContent).toBe('closed');
  });

  test('locks body scroll while the drawer is open and releases it on close', () => {
    renderOpen();
    expect(document.body.style.overflow).toBe('hidden');

    cleanup();
    expect(document.body.style.overflow).not.toBe('hidden');
  });

  test('moves focus to the close button on open and restores it on close', async () => {
    function Harness() {
      const [open, setOpen] = useState(false);
      return (
        <>
          <button type="button" onClick={() => setOpen(true)}>فتح</button>
          <DetailsDrawer open={open} onOpenChange={setOpen} title="تفاصيل المنتج" fields={fields} />
        </>
      );
    }
    render(<Harness />);
    const opener = screen.getByRole('button', { name: 'فتح' });
    opener.focus();
    fireEvent.click(opener);

    await waitFor(() => expect(screen.getByRole('button', { name: 'إغلاق' })).toHaveFocus());

    fireEvent.click(screen.getByRole('button', { name: 'إغلاق' }));
    await waitFor(() => expect(opener).toHaveFocus());
  });
});
