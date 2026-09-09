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
