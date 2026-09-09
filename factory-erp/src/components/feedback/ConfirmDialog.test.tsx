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
