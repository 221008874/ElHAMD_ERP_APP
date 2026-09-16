import { render, screen, cleanup, fireEvent, within } from '@testing-library/react';
import { describe, test, beforeEach, afterEach, expect } from 'vitest';
import '@testing-library/jest-dom';
import { SelectField } from './SelectField';
import {
  accountOption,
  supplierOption,
  warehouseOption,
  userOption,
  matchesOptionQuery,
  optionHaystack,
} from '../../lib/selectLabels';
import { matchAuditUserFilter } from '../../lib/auditUserFilter';

beforeEach(() => {
  cleanup();
});

afterEach(() => {
  cleanup();
});

function openDropdown(container: HTMLElement) {
  const button = container.querySelector('button[aria-haspopup="listbox"]') as HTMLButtonElement;
  fireEvent.click(button);
  return button;
}

describe('migrated selectors: AccountingSettingsPage (18 default accounts)', () => {
  const postingAccounts = [
    { id: 'acc-cash', code: '1110', name: 'النقدية', accountType: 'asset' },
    { id: 'acc-rev', code: '4110', name: 'إيرادات المبيعات', accountType: 'revenue' },
  ];
  const accountOptions = postingAccounts.map((a) => accountOption(a));

  test('options keep the account id as value with human name primary', () => {
    expect(accountOptions[0]).toMatchObject({ value: 'acc-cash', label: 'النقدية', code: '1110' });
    expect(accountOptions[0]!.secondary).toContain('asset');
  });

  test('collapsed selection shows name + code, never a bare id', () => {
    const { container } = render(
      <SelectField id="cash" options={accountOptions} value="acc-cash" onChange={() => {}} placeholder="غير محدد" />,
    );
    const button = container.querySelector('button[aria-haspopup="listbox"]') as HTMLButtonElement;
    expect(button).toHaveTextContent('النقدية · 1110');
    expect(button.textContent).not.toContain('acc-cash');
  });

  test('empty selection shows the "غير محدد" placeholder (optional semantics preserved)', () => {
    const { container } = render(
      <SelectField id="cash-empty" options={accountOptions} value="" onChange={() => {}} placeholder="غير محدد" />,
    );
    const button = container.querySelector('button[aria-haspopup="listbox"]') as HTMLButtonElement;
    expect(button).toHaveTextContent('غير محدد');
  });

  test('search matches by name and by code', () => {
    const { container } = render(
      <SelectField id="cash-search" options={accountOptions} placeholder="غير محدد" />,
    );
    openDropdown(container);
    const search = screen.getByPlaceholderText('بحث بالاسم أو الكود...') as HTMLInputElement;
    fireEvent.change(search, { target: { value: '1110' } });
    expect(within(screen.getByRole('listbox')).getAllByRole('option')).toHaveLength(1);
    fireEvent.change(search, { target: { value: 'المبيعات' } });
    const items = within(screen.getByRole('listbox')).getAllByRole('option');
    expect(items).toHaveLength(1);
    expect(items[0]).toHaveTextContent('إيرادات المبيعات');
  });
});

describe('migrated selectors: RequisitionsPage PO-creation supplier', () => {
  const suppliers = [
    { id: 'sup-1', code: 'SUP-001', name: 'النور للتوريدات', phone: '0123', isActive: true },
  ];
  const supplierOptions = suppliers.map((s) => supplierOption(s));

  test('supplier option is name-led with code badge, value stays the supplier id', () => {
    expect(supplierOptions[0]).toMatchObject({ value: 'sup-1', label: 'النور للتوريدات', code: 'SUP-001' });
  });

  test('selecting a supplier fires onChange with the id (PO creation contract)', () => {
    const seen: string[] = [];
    const { container } = render(
      <SelectField
        id="po-supplier"
        options={supplierOptions}
        value=""
        onChange={(e) => seen.push(e.target.value)}
        placeholder="اختر المورد..."
      />,
    );
    openDropdown(container);
    fireEvent.click(within(screen.getByRole('listbox')).getByRole('option'));
    expect(seen).toEqual(['sup-1']);
  });

  test('search finds the supplier by name or code', () => {
    const hay = optionHaystack(supplierOptions[0]!);
    expect(matchesOptionQuery(hay, 'النور')).toBe(true);
    expect(matchesOptionQuery(hay, 'SUP-001')).toBe(true);
  });
});

describe('migrated selectors: GeneralSettingsPage default warehouse', () => {
  const warehouseOptions = [
    warehouseOption({ id: 'wh-1', code: 'WH-1', name: 'المخزن الرئيسي', city: 'القاهرة' }),
  ];

  test('warehouse option shows name + code with city context, value stays the id', () => {
    expect(warehouseOptions[0]).toMatchObject({
      value: 'wh-1',
      label: 'المخزن الرئيسي',
      code: 'WH-1',
      secondary: 'القاهرة',
    });
  });

  test('collapsed selection is understandable without opening', () => {
    const { container } = render(
      <SelectField
        id="default-warehouse"
        options={warehouseOptions}
        value="wh-1"
        onChange={() => {}}
        placeholder="بدون مخزن افتراضي"
      />,
    );
    const button = container.querySelector('button[aria-haspopup="listbox"]') as HTMLButtonElement;
    expect(button).toHaveTextContent('المخزن الرئيسي · WH-1');
  });
});

describe('migrated selectors: AuditLogsPage user filter', () => {
  const users = [
    { id: 'u-1', displayName: 'أحمد محمد', email: 'ahmed@example.com', roleId: 'admin', isActive: true },
    { id: 'u-2', displayName: 'سارة علي', email: 'sara@example.com', roleId: 'staff', isActive: true },
  ];
  const userOptions = users.map((u) => userOption(u));

  test('user option is display-name-led with email secondary (no bare id)', () => {
    expect(userOptions[0]).toMatchObject({ value: 'u-1', label: 'أحمد محمد' });
    expect(userOptions[0]!.secondary).toContain('ahmed@example.com');
    const hay = optionHaystack(userOptions[0]!);
    expect(hay).not.toContain('u-1');
  });

  test('filter resolves the selected id to the user email', () => {
    const log = { userId: 'u-1', userEmail: 'ahmed@example.com' };
    expect(matchAuditUserFilter(log, 'u-1', users)).toBe(true);
    expect(matchAuditUserFilter({ userId: 'u-2', userEmail: 'sara@example.com' }, 'u-1', users)).toBe(false);
  });

  test('empty filter matches everything; unknown id falls back to id/email equality', () => {
    const log = { userId: 'u-9', userEmail: 'gone@example.com' };
    expect(matchAuditUserFilter(log, '', users)).toBe(true);
    expect(matchAuditUserFilter(log, 'u-9', users)).toBe(true);
    expect(matchAuditUserFilter(log, 'gone@example.com', users)).toBe(true);
    expect(matchAuditUserFilter(log, 'u-other', users)).toBe(false);
  });

  test('dropdown collapses to the display name', () => {
    const { container } = render(
      <SelectField id="audit-user" options={userOptions} value="u-2" onChange={() => {}} placeholder="filter" />,
    );
    const button = container.querySelector('button[aria-haspopup="listbox"]') as HTMLButtonElement;
    expect(button).toHaveTextContent('سارة علي');
    expect(button.textContent).not.toContain('u-2');
  });
});

describe('migrated selectors: GeneralLedger account filter', () => {
  const accounts = [
    { id: 'a-1', code: '1110', name: 'النقدية', accountType: 'asset', allowPosting: true },
    { id: 'a-2', code: '1100', name: 'أصول مجمعة', accountType: 'asset', allowPosting: false },
  ];
  // Same allowPosting rule as GeneralLedgerTab.
  const accountOptions = accounts.filter((a) => a.allowPosting).map((a) => accountOption(a));

  test('only posting accounts are offered, values stay account ids', () => {
    expect(accountOptions).toHaveLength(1);
    expect(accountOptions[0]).toMatchObject({ value: 'a-1', label: 'النقدية', code: '1110' });
  });

  test('empty selection means "جميع الحسابات" placeholder', () => {
    const { container } = render(
      <SelectField id="gl-account" options={accountOptions} value="" onChange={() => {}} placeholder="جميع الحسابات" />,
    );
    const button = container.querySelector('button[aria-haspopup="listbox"]') as HTMLButtonElement;
    expect(button).toHaveTextContent('جميع الحسابات');
  });
});
