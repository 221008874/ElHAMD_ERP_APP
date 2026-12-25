import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import { axe, toHaveNoViolations } from 'jest-axe';
import { describe, test, beforeEach, afterEach, expect, vi } from 'vitest';
import '@testing-library/jest-dom';
import { ShortcutsDialog } from './ShortcutsDialog';
import { __resetModalStack } from '../../lib/modalStack';

expect.extend(toHaveNoViolations);

beforeEach(() => {
  cleanup();
  __resetModalStack();
});

afterEach(() => {
  cleanup();
  __resetModalStack();
});

describe('ShortcutsDialog', () => {
  test('passes axe checks', async () => {
    const { container } = render(<ShortcutsDialog open onOpenChange={vi.fn()} />);
    const results = await axe(container);
    expect(results).toHaveNoViolations();
  });

  test('lists the palette and navigation shortcuts', () => {
    render(<ShortcutsDialog open onOpenChange={vi.fn()} />);
    expect(screen.getByRole('dialog', { name: 'اختصارات لوحة المفاتيح' })).toBeInTheDocument();
    expect(screen.getByText('فتح لوحة الأوامر (بحث سريع في كل الصفحات)')).toBeInTheDocument();
    expect(screen.getByText('عرض قائمة الاختصارات')).toBeInTheDocument();
    expect(screen.getByText('التنقل بين نتائج لوحة الأوامر')).toBeInTheDocument();
  });

  test('Escape requests close', () => {
    const onOpenChange = vi.fn();
    render(<ShortcutsDialog open onOpenChange={onOpenChange} />);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  test('renders nothing while closed', () => {
    render(<ShortcutsDialog open={false} onOpenChange={vi.fn()} />);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});
