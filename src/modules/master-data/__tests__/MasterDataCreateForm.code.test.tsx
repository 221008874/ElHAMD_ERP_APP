/**
 * A master-data create form must never be a dead end on a duplicate code.
 *
 * The auto-generated code is a *suggestion* derived from the codes currently on
 * screen, so it is stale whenever the list page has not resolved yet — which is
 * exactly the state a user is in when they click "add" straight after
 * navigating. The suggestion then collides on save. With the code field
 * `disabled` there was no recourse at all: the rejection surfaced only as a
 * four-second toast and the dialog just sat there, looking like a save that
 * silently did nothing.
 *
 * The field is therefore editable, and a collision is attached to the field
 * itself so it stays until the code is corrected.
 */
import { render, screen, waitFor, fireEvent, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import '@testing-library/jest-dom';
import type { ReactNode } from 'react';

const suppliers = vi.hoisted(() => ({
  listActive: vi.fn(),
  getById: vi.fn(),
  createWithAudit: vi.fn(),
  updateWithAudit: vi.fn(),
  softDeleteWithAudit: vi.fn(),
}));

vi.mock('../../../services/SuppliersService', () => ({ suppliersService: suppliers }));

vi.mock('../../../stores/authStore', () => ({
  useAuthStore: () => ({ user: { id: 'u1', email: 'u@test.com' }, hasPermission: () => true }),
}));

const toast = vi.hoisted(() => vi.fn());
vi.mock('../../../components/feedback/toast/Toast', () => ({ useToast: () => ({ toast }) }));

import SuppliersPage from '../pages/SuppliersPage';

function wrapper({ children }: { children: ReactNode }) {
  return wrap(children, '/master-data/suppliers?create=1');
}

function wrap(children: ReactNode, entry: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  return (
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[entry]}>{children}</MemoryRouter>
    </QueryClientProvider>
  );
}

async function openCreateDialog() {
  return waitFor(() => screen.getByRole('dialog'));
}

function fillRequiredFields(dialog: HTMLElement, code: string) {
  const set = (name: string, value: string) => {
    const input = dialog.querySelector(`[name="${name}"]`) as HTMLInputElement | null;
    if (!input) throw new Error(`no control registered for ${name}`);
    fireEvent.change(input, { target: { value } });
  };
  set('code', code);
  set('name', 'Runner supplier');
  set('contactPerson', 'Runner contact');
  set('phone', '0500000000');
  set('address.line1', 'شارع الاختبار');
  set('address.city', 'الاقصر');
  set('address.country', 'مصر');
}

function saveButton(dialog: HTMLElement) {
  return within(dialog).getAllByRole('button').at(-1) as HTMLButtonElement;
}

/** The list is still loading: the auto suggestion falls back to the first code. */
const LIST_STILL_LOADING = { data: [], hasMore: false, lastCursor: undefined };
/** The list resolved, so the suggestion no longer collides. */
const LIST_RESOLVED = {
  data: [{ id: 'ruN2', code: 'SUP-001', name: 'شركة توريدة' }],
  hasMore: false,
  lastCursor: undefined,
};

beforeEach(() => {
  vi.clearAllMocks();
  suppliers.listActive.mockResolvedValue(LIST_STILL_LOADING);
  suppliers.getById.mockResolvedValue(null);
  suppliers.createWithAudit.mockResolvedValue({ id: 'SUP-002' });
});

describe('supplier create form code handling', () => {
  it('lets the operator correct a stale auto-generated code', async () => {
    render(<SuppliersPage />, { wrapper });
    const dialog = await openCreateDialog();

    // The suggestion itself is still a plain first code, but it is now editable
    // rather than locked, which is what makes a collision recoverable.
    const codeInput = dialog.querySelector('[name="code"]') as HTMLInputElement;
    expect(codeInput.value).toBe('SUP-001');
    expect(codeInput).not.toBeDisabled();

    fireEvent.change(codeInput, { target: { value: 'UT0001S' } });
    expect(codeInput).toHaveValue('UT0001S');
  }, 20000);

  it('surfaces a duplicate-code rejection on the code field, not only as a toast', async () => {
    suppliers.createWithAudit.mockRejectedValue(new Error('Supplier code "SUP-001" is already in use'));
    render(<SuppliersPage />, { wrapper });
    const dialog = await openCreateDialog();
    fillRequiredFields(dialog, 'SUP-001');

    fireEvent.click(saveButton(dialog));

    const alert = await within(dialog).findByRole('alert', {}, { timeout: 3000 });
    // Arabic, actionable, and — importantly — WITHOUT the rejected identifier
    // echoed back. The English service string used to be rendered verbatim here
    // (`Supplier code "SUP-001" is already in use`).
    expect(alert.textContent).toBe('الكود مستخدم بالفعل في سجلات أخرى. اختر كوداً مختلفاً.');
    expect(alert.textContent).not.toMatch(/SUP-001/);
    // The dialog is still open, and the reason is on the field that must change.
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  }, 20000);

  it('keeps the collision visible until the code is corrected', async () => {
    suppliers.createWithAudit.mockRejectedValue(new Error('Supplier code "SUP-001" is already in use'));
    render(<SuppliersPage />, { wrapper });
    const dialog = await openCreateDialog();
    fillRequiredFields(dialog, 'SUP-001');

    fireEvent.click(saveButton(dialog));
    await within(dialog).findByRole('alert', {}, { timeout: 3000 });

    // A toast is transient; the field error must outlive it.
    suppliers.createWithAudit.mockResolvedValue({ id: 'SUP-900' });
    const codeInput = dialog.querySelector('[name="code"]') as HTMLInputElement;
    fireEvent.change(codeInput, { target: { value: 'UT0001S' } });
    fireEvent.click(saveButton(dialog));

    await waitFor(() => expect(suppliers.createWithAudit).toHaveBeenCalledTimes(2), { timeout: 3000 });
    expect(suppliers.createWithAudit.mock.calls[1]?.[0]).toMatchObject({ code: 'UT0001S' });
  }, 20000);

  it('still reports an unrelated backend failure as a toast', async () => {
    suppliers.createWithAudit.mockRejectedValue(
      new Error('PERMISSION_DENIED: Missing or insufficient permissions'),
    );
    render(<SuppliersPage />, { wrapper });
    const dialog = await openCreateDialog();
    fillRequiredFields(dialog, 'UT0001S');

    fireEvent.click(saveButton(dialog));

    await waitFor(() => expect(toast).toHaveBeenCalled(), { timeout: 3000 });
    expect(toast.mock.calls[0]?.[0]).toMatchObject({ type: 'error' });
    expect(within(dialog).queryAllByRole('alert')).toHaveLength(0);
  }, 20000);

  it('saves with no collision once the list has loaded', async () => {
    suppliers.listActive.mockResolvedValue(LIST_RESOLVED);
    render(<SuppliersPage />, { wrapper: ({ children }) => wrap(children, '/master-data/suppliers') });

    // Wait for the list to actually resolve, then open the dialog the way a user
    // who can see the data would.
    await waitFor(() => expect(screen.getByText('شركة توريدة')).toBeInTheDocument(), { timeout: 3000 });
    fireEvent.click(screen.getByRole('button', { name: 'إضافة مورد' }));
    const dialog = await openCreateDialog();

    const codeInput = dialog.querySelector('[name="code"]') as HTMLInputElement;
    expect(codeInput.value).toBe('SUP-002');
    fillRequiredFields(dialog, 'SUP-002');

    fireEvent.click(saveButton(dialog));

    await waitFor(() => expect(suppliers.createWithAudit).toHaveBeenCalled(), { timeout: 3000 });
    expect(within(dialog).queryAllByRole('alert')).toHaveLength(0);
  }, 20000);
});
