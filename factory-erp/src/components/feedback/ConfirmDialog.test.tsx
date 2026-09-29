import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import { axe, toHaveNoViolations } from 'jest-axe';
import { ConfirmDialog } from './ConfirmDialog';
import { describe, test, beforeEach, afterEach, vi } from 'vitest';
import '@testing-library/jest-dom';

expect.extend(toHaveNoViolations);

beforeEach(() => {
  cleanup();
});

afterEach(() => {
  cleanup();
});

describe('ConfirmDialog accessibility', () => {
  test('passes axe checks when open', async () => {
    render(
      <ConfirmDialog
        open
        onOpenChange={vi.fn()}
        title="حذف المنتج"
        description="هل أنت متأكد من حذف هذا المنتج؟"
        onConfirm={vi.fn()}
      />,
    );
    const results = await axe(document.body);
    expect(results).toHaveNoViolations();
  });

  test('dialog title and description are programmatically associated', () => {
    render(
      <ConfirmDialog
        open
        onOpenChange={vi.fn()}
        title="حذف المنتج"
        description="هل أنت متأكد من حذف هذا المنتج؟"
        onConfirm={vi.fn()}
      />,
    );
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    const labelledBy = dialog.getAttribute('aria-labelledby');
    const describedBy = dialog.getAttribute('aria-describedby');
    expect(labelledBy).not.toBeNull();
    expect(describedBy).not.toBeNull();
    expect(document.getElementById(labelledBy as string)).toHaveTextContent('حذف المنتج');
    expect(document.getElementById(describedBy as string)).toHaveTextContent(
      'هل أنت متأكد من حذف هذا المنتج؟',
    );
  });

  test('escape closes the dialog', () => {
    const onOpenChange = vi.fn();
    render(
      <ConfirmDialog
        open
        onOpenChange={onOpenChange}
        title="حذف المنتج"
        description="هل أنت متأكد؟"
        onConfirm={vi.fn()}
      />,
    );
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});

/**
 * The panel is capped at `max-h-[85dvh]` (≈483px at 320×568) and only
 * `children` scroll. The header — title plus `description` — was neither
 * scrollable nor height-capped, and 59 call sites pass a single 250–500
 * character Arabic string as the description. A 450-character description in a
 * 240px column is ~25 lines ≈ 500px, so the HEADER ALONE exceeded the cap and
 * the confirm/cancel footer — the only way to resolve a destructive prompt —
 * was pushed out of the dialog entirely.
 */
describe('ConfirmDialog viewport containment', () => {
  // A real 500-character Arabic string, of the kind ProductionOrdersPage:470,
  // BomsPage:254/264 and PurchaseOrdersPage:534 pass inline.
  const LONG_DESCRIPTION = (
    'سيتم التراجع عن هذه العملية بشكل نهائي ولا يمكن استرجاع البيانات بعد الحفظ. ' +
    'يرجى التأكد من مراجعة جميع الأصناف المرتبطة بالطلب قبل المتابعة، حيث إن ' +
    'الحذف يؤثر على أرصدة المخزون وعلى التقارير المالية السابقة، وسيتم إشعار ' +
    'المسؤول عن المستودع فور إتمام العملية. كما سيتم إلغاء الحجوزات المرتبطة ' +
    'بهذا الطلب وإلغاء التخصيص الذي تم على الكميات المنصرفة. ' +
    'لا يمكن التراجع عن هذا الإجراء بعد تأكيده، وقد يؤثر على دقة التقارير ' +
    'المالية الشهرية نهاية الشهر الجاري. هل تريد المتابعة بالفعل؟'
  );

  test('a 500-character description cannot push the footer out of the dialog', () => {
    expect(LONG_DESCRIPTION.length).toBeGreaterThan(450);
    render(
      <ConfirmDialog
        open
        onOpenChange={vi.fn()}
        title="إلغاء طلب الشراء"
        description={LONG_DESCRIPTION}
        onConfirm={vi.fn()}
      />,
    );

    const dialog = screen.getByRole('dialog');
    const header = dialog.firstElementChild as HTMLElement;
    const description = document.getElementById(dialog.getAttribute('aria-describedby') as string)!;

    // The header is fixed-height: it can never absorb the description's growth.
    expect(header.className).toContain('shrink-0');
    // The variable part of the header is what scrolls, bounded well below the
    // panel cap so the footer is always reachable.
    expect(description.className).toContain('max-h-[28dvh]');
    expect(description.className).toContain('overflow-y-auto');
    expect(description).toHaveTextContent(LONG_DESCRIPTION);

    const footer = header.nextElementSibling as HTMLElement;
    expect(footer.className).toContain('shrink-0');
  });

  test('the footer wraps so a long Arabic label cannot push the buttons out', () => {
    render(
      <ConfirmDialog
        open
        onOpenChange={vi.fn()}
        title="تأكيد"
        description="وصف"
        confirmLabel="اعتماد وإرسال للعميل"
        onConfirm={vi.fn()}
      />,
    );

    const confirm = screen.getByRole('button', { name: 'اعتماد وإرسال للعميل' });
    const footer = confirm.parentElement as HTMLElement;
    expect(footer.className).toContain('flex-wrap');
    // The primary action spans the full width on a phone and goes back to its
    // content width from `sm` up.
    expect(confirm.className).toContain('flex-1');
    expect(confirm.className).toContain('sm:flex-none');
    // An Arabic label must never break mid-word.
    expect(confirm.className).toContain('whitespace-nowrap');
    // 40px, matching FormDialog's footer and the shared form-control target
    // (this row was `h-9`).
    expect(confirm.className).toContain('h-10');
  });

  test('the overlay inset is narrower on a phone than on a desktop', () => {
    render(
      <ConfirmDialog open onOpenChange={vi.fn()} title="تأكيد" description="وصف" onConfirm={vi.fn()} />,
    );
    const overlay = screen.getByRole('dialog').parentElement as HTMLElement;
    expect(overlay.className).toContain('p-2');
    expect(overlay.className).toContain('sm:p-4');
  });

  test('the title keeps its full text recoverable and does not clip Arabic descenders', () => {
    const title = 'اعتماد أمر إنتاج PO-2026-0007 للوردية الليلية';
    render(
      <ConfirmDialog open onOpenChange={vi.fn()} title={title} description="وصف" onConfirm={vi.fn()} />,
    );
    const heading = screen.getByRole('heading', { name: title });
    expect(heading).toHaveAttribute('title', title);
    expect(heading.className).toContain('truncate');
    // `leading-none` (line-height 1) clips Arabic descenders and diacritics.
    expect(heading.className).toContain('leading-snug');
  });
});
