import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import { axe, toHaveNoViolations } from 'jest-axe';
import { DetailsDrawer } from './DetailsDrawer';
import { describe, test, beforeEach, afterEach, vi } from 'vitest';
import '@testing-library/jest-dom';

expect.extend(toHaveNoViolations);

beforeEach(() => {
  cleanup();
});

afterEach(() => {
  cleanup();
});

const fields = [
  { label: 'الاسم', value: 'منتج تجريبي' },
  { label: 'الكود', value: 'P-001' },
];

function renderOpen(onOpenChange = vi.fn()) {
  return render(
    <DetailsDrawer open onOpenChange={onOpenChange} title="تفاصيل المنتج" fields={fields} />,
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
