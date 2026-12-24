import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react';
import { axe, toHaveNoViolations } from 'jest-axe';
import { FormDialog } from './FormDialog';
import { describe, test, beforeEach, afterEach, vi } from 'vitest';
import '@testing-library/jest-dom';

expect.extend(toHaveNoViolations);

beforeEach(() => {
  cleanup();
});

afterEach(() => {
  cleanup();
});

function renderOpen(onOpenChange = vi.fn(), error: string | null = null) {
  return render(
    <FormDialog
      open
      onOpenChange={onOpenChange}
      title="إضافة منتج"
      description="أدخل بيانات المنتج"
      onSave={vi.fn()}
      error={error}
    >
      <input aria-label="اسم المنتج" />
    </FormDialog>,
  );
}

describe('FormDialog accessibility', () => {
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
    expect(document.getElementById(labelledBy as string)).toHaveTextContent('إضافة منتج');
    expect(dialog).toHaveAttribute('aria-describedby');
  });

  test('escape closes the dialog', () => {
    const onOpenChange = vi.fn();
    renderOpen(onOpenChange);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  test('focus moves into the dialog when opened', async () => {
    renderOpen();
    await waitFor(() => {
      expect(screen.getByLabelText('اسم المنتج')).toHaveFocus();
    });
  });

  test('tab wraps from last to first focusable element', () => {
    renderOpen();
    const close = screen.getByRole('button', { name: 'إغلاق' });
    const save = screen.getByRole('button', { name: 'حفظ' });
    save.focus();
    fireEvent.keyDown(document, { key: 'Tab' });
    expect(close).toHaveFocus();
  });

  test('shift+tab wraps from first to last focusable element', () => {
    renderOpen();
    const close = screen.getByRole('button', { name: 'إغلاق' });
    const save = screen.getByRole('button', { name: 'حفظ' });
    close.focus();
    fireEvent.keyDown(document, { key: 'Tab', shiftKey: true });
    expect(save).toHaveFocus();
  });

  test('error is announced as an alert', async () => {
    renderOpen(vi.fn(), 'حدث خطأ أثناء الحفظ');
    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent('حدث خطأ أثناء الحفظ');
    const results = await axe(document.body);
    expect(results).toHaveNoViolations();
  });
});

/**
 * Same containment failure as `ConfirmDialog`, smaller amplitude: the panel is
 * `max-h-[85dvh]` and only the body scrolls, so an unbounded header could
 * consume the whole cap and leave the footer — the only way to save — out of
 * reach. Fixed identically so the two shared dialogs cannot drift apart.
 */
describe('FormDialog viewport containment', () => {
  const LONG_DESCRIPTION =
    'أدخل جميع بيانات الصنف المطلوبة قبل الحفظ، مع مراعاة أن الحفظ سيثبّت الأسعار ' +
    'وسعر الوحدة لن يكون قابلاً للتعديل لاحقاً من إعدادات النظام. ' +
    'تأكد من اختيار الوحدة الصحيحة والتصنيف الصحيح حتى لا يخطئ حساب المخزون. ' +
    'هل تريد المتابعة؟';

  test('a long description cannot push the footer out of the dialog', () => {
    render(
      <FormDialog
        open
        onOpenChange={vi.fn()}
        title="تعديل صنف"
        description={LONG_DESCRIPTION}
        onSave={vi.fn()}
      >
        <input aria-label="الاسم" />
      </FormDialog>,
    );

    const dialog = screen.getByRole('dialog');
    const header = dialog.firstElementChild as HTMLElement;
    const description = document.getElementById(dialog.getAttribute('aria-describedby') as string)!;

    expect(header.className).toContain('shrink-0');
    expect(description.className).toContain('max-h-[28dvh]');
    expect(description.className).toContain('overflow-y-auto');
    expect(description).toHaveTextContent(LONG_DESCRIPTION);

    const footer = screen.getByRole('button', { name: 'حفظ' }).parentElement as HTMLElement;
    expect(footer.className).toContain('shrink-0');
  });

  test('the footer wraps so a long Arabic save label cannot push the buttons out', () => {
    render(
      <FormDialog
        open
        onOpenChange={vi.fn()}
        title="حفظ"
        onSave={vi.fn()}
        saveLabel="اعتماد وإرسال للاعتماد"
      >
        <input aria-label="الاسم" />
      </FormDialog>,
    );

    const save = screen.getByRole('button', { name: 'اعتماد وإرسال للاعتماد' });
    const footer = save.parentElement as HTMLElement;
    expect(footer.className).toContain('flex-wrap');
    expect(save.className).toContain('flex-1');
    expect(save.className).toContain('sm:flex-none');
    expect(save.className).toContain('whitespace-nowrap');
  });

  test('the overlay inset is narrower on a phone than on a desktop', () => {
    renderOpen();
    const overlay = screen.getByRole('dialog').parentElement as HTMLElement;
    expect(overlay.className).toContain('p-2');
    expect(overlay.className).toContain('sm:p-4');
  });

  test('the title keeps its full text recoverable and does not clip Arabic descenders', () => {
    const title = 'تعديل أمر شراء PO-2026-0042';
    render(
      <FormDialog open onOpenChange={vi.fn()} title={title} onSave={vi.fn()}>
        <input aria-label="الاسم" />
      </FormDialog>,
    );
    const heading = screen.getByRole('heading', { name: title });
    expect(heading).toHaveAttribute('title', title);
    expect(heading.className).toContain('truncate');
    expect(heading.className).toContain('leading-snug');
  });

  test('the body stays a div, not a form, so nested react-hook-form forms are safe', () => {
    render(
      <FormDialog open onOpenChange={vi.fn()} title="حفظ" onSave={vi.fn()}>
        <form aria-label="النموذج الداخلي" />
      </FormDialog>,
    );
    const dialog = screen.getByRole('dialog');
    // A wrapper <form> around a child <form> submits natively on Enter (a
    // full-page GET reload that looks exactly like a successful save).
    expect(dialog.querySelector('form')).toHaveAccessibleName('النموذج الداخلي');
    expect(dialog.querySelectorAll('form')).toHaveLength(1);
  });
});

/**
 * Closing a half-filled dialog with Escape, the X or the backdrop used to
 * discard the work silently. The guard turns that into an explicit choice,
 * while a programmatic close (after save) and the Cancel button stay direct.
 */
describe('FormDialog unsaved-changes guard', () => {
  function typeIntoField() {
    fireEvent.input(screen.getByLabelText('اسم المنتج'), { target: { value: 'مسمار' } });
  }

  test('Escape after an edit asks before discarding', () => {
    const onOpenChange = vi.fn();
    renderOpen(onOpenChange);
    typeIntoField();

    fireEvent.keyDown(document, { key: 'Escape' });

    expect(onOpenChange).not.toHaveBeenCalled();
    expect(screen.getByRole('alertdialog', { name: 'تغييرات غير محفوظة' })).toBeInTheDocument();
  });

  test('the backdrop and the X button are guarded too', () => {
    const onOpenChange = vi.fn();
    renderOpen(onOpenChange);
    typeIntoField();

    fireEvent.click(screen.getByRole('button', { name: 'إغلاق' }));
    expect(onOpenChange).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('dialog').previousElementSibling as Element);
    expect(onOpenChange).not.toHaveBeenCalled();
  });

  test('confirming the discard closes the dialog', () => {
    const onOpenChange = vi.fn();
    renderOpen(onOpenChange);
    typeIntoField();
    fireEvent.keyDown(document, { key: 'Escape' });

    fireEvent.click(screen.getByRole('button', { name: 'تجاهل والإغلاق' }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  test('continuing to edit dismisses the prompt and keeps the dialog', () => {
    const onOpenChange = vi.fn();
    renderOpen(onOpenChange);
    typeIntoField();
    fireEvent.keyDown(document, { key: 'Escape' });

    fireEvent.click(screen.getByRole('button', { name: 'متابعة التحرير' }));
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(onOpenChange).not.toHaveBeenCalled();
  });

  test('a second Escape dismisses the prompt instead of closing', () => {
    const onOpenChange = vi.fn();
    renderOpen(onOpenChange);
    typeIntoField();
    fireEvent.keyDown(document, { key: 'Escape' });
    fireEvent.keyDown(document, { key: 'Escape' });

    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(onOpenChange).not.toHaveBeenCalled();
  });

  test('a clean dialog closes on Escape with no prompt', () => {
    const onOpenChange = vi.fn();
    renderOpen(onOpenChange);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
  });
});
