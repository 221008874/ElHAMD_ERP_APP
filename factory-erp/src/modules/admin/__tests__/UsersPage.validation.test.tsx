/**
 * PHASE 7 - UsersPage form validation must actually EXECUTE.
 *
 * The defect: `userFormSchema` was attached to `useForm({ resolver })`, but a
 * React Hook Form resolver only runs on a submit path (`handleSubmit` /
 * `trigger`). The save handler called `form.getValues()`, which returns raw
 * values with no validation, so the schema was decorative and an invalid
 * payload (blank email, empty display name, no role) reached the mutation or the
 * `/api/users/create` request.
 *
 * These tests assert the behaviour the acceptance criteria call for: the
 * validation path runs, invalid input never reaches a mutation, and valid input
 * still works.
 */
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import '@testing-library/jest-dom';
import type { ReactNode } from 'react';

const hasPermission = vi.hoisted(() => vi.fn(() => true));
const currentUser = vi.hoisted(() => ({ id: 'me', email: 'me@test.com' }));
const getIdToken = vi.hoisted(() => vi.fn(async () => 'token'));
const fetchMock = vi.hoisted(() => vi.fn());

vi.mock('../../../stores/authStore', () => ({
  useAuthStore: () => ({ user: currentUser, hasPermission }),
}));

vi.mock('../../../lib/firebase', () => ({
  auth: { currentUser: { getIdToken } },
}));

vi.mock('../../../services/AuthorizationService', () => ({
  AuthorizationService: { invalidateCache: vi.fn(), clearCache: vi.fn(), init: vi.fn() },
}));

vi.mock('../../../components/feedback/toast/Toast', () => ({ useToast: () => ({ toast: vi.fn() }) }));

const userPage = vi.hoisted(() => ({
  listActive: vi.fn(), getById: vi.fn(), updateWithAudit: vi.fn(), softDeleteWithAudit: vi.fn(),
}));
vi.mock('../../../services/UsersService', () => ({
  usersService: userPage,
  isDeletedUser: (u: { deletedAt?: unknown }) => u?.deletedAt != null,
}));

const roles = vi.hoisted(() => ({ current: [] as Array<Record<string, unknown>> }));
vi.mock('../../../hooks/useRoles', () => ({ useRoles: () => ({ data: roles.current }) }));

import UsersPage from '../pages/UsersPage';

const ROLE = { id: 'role-1', name: 'محاسب', permissions: ['users:read'], isActive: true };

function wrapper({ children }: { children: ReactNode }) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return <QueryClientProvider client={qc}><MemoryRouter>{children}</MemoryRouter></QueryClientProvider>;
}

beforeEach(() => {
  vi.clearAllMocks();
  cleanup();
  hasPermission.mockReturnValue(true);
  getIdToken.mockResolvedValue('token');
  roles.current = [ROLE];
  userPage.listActive.mockResolvedValue({ data: [], hasMore: false, totalCount: 0 });
  userPage.getById.mockResolvedValue(null);
  userPage.updateWithAudit.mockResolvedValue(undefined);
  fetchMock.mockReset();
  fetchMock.mockResolvedValue({ ok: true, json: async () => ({ uid: 'new-uid' }) });
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

async function openCreateDialog() {
  render(<UsersPage />, { wrapper });
  const add = await screen.findByRole('button', { name: /إضافة|add/i });
  fireEvent.click(add);
  await screen.findByRole('dialog');
}

/**
 * `SelectField` is a custom listbox, so choosing a role means opening it and
 * clicking the option - `fireEvent.change` does not apply to it.
 */
function chooseRole(label: RegExp | string) {
  const trigger = screen.getByRole('button', { name: /اختر الدور|الدور/ });
  fireEvent.click(trigger);
  fireEvent.click(screen.getByRole('option', { name: label }));
}

/** The dialog's save control; the label is the same for create and edit. */
function saveButton() {
  return screen.getByRole('button', { name: /حفظ|save/i });
}

describe('UsersPage validation path', () => {
  it('REGRESSION: an invalid create payload never reaches the API', async () => {
    await openCreateDialog();

    // Leave everything blank: no email, no display name, no role.
    fireEvent.click(saveButton());

    // The validation path ran and blocked the request.
    await waitFor(() => {
      expect(fetchMock).not.toHaveBeenCalled();
    });
    // And the user is told what went wrong rather than seeing a silent no-op.
    await waitFor(() => {
      expect(screen.getByText('يرجى تصحيح الحقول المطلوبة.')).toBeInTheDocument();
    });
  });

  it('REGRESSION: a blank email alone is rejected before any request', async () => {
    await openCreateDialog();

    fireEvent.change(screen.getByLabelText(/البريد الإلكتروني/), { target: { value: 'not-an-email' } });
    fireEvent.change(screen.getByLabelText(/الاسم/), { target: { value: 'أحمد' } });
    fireEvent.click(saveButton());

    await waitFor(() => {
      expect(fetchMock).not.toHaveBeenCalled();
    });
  });

  it('REGRESSION: a too-short password on create is rejected before any request', async () => {
    await openCreateDialog();

    fireEvent.change(screen.getByLabelText(/البريد الإلكتروني/), { target: { value: 'a@b.com' } });
    fireEvent.change(screen.getByLabelText(/كلمة المرور/), { target: { value: 'short' } });
    fireEvent.change(screen.getByLabelText(/الاسم/), { target: { value: 'أحمد' } });
    fireEvent.click(saveButton());

    await waitFor(() => {
      expect(fetchMock).not.toHaveBeenCalled();
    });
  });

  it('a VALID payload still performs the mutation', async () => {
    // Exercised through the EDIT path, where `openEdit` seeds the form with the
    // user's existing roleId. That keeps this test about the validation gate
    // (valid input still works) rather than about driving the custom
    // `SelectField` listbox, which has its own suites. Create-path payload
    // validity is asserted directly against the schema below.
    userPage.listActive.mockResolvedValue({
      data: [{
        id: 'u-1', email: 'existing@example.com', displayName: 'sara',
        roleId: 'role-1', phone: '', isActive: true, deletedAt: null,
      }],
      hasMore: false,
      totalCount: 1,
    });

    render(<UsersPage />, { wrapper });
    const edit = await screen.findByRole('button', { name: /تعديل/ });
    fireEvent.click(edit);
    await screen.findByRole('dialog');

    const nameInput = screen.getByLabelText(/الاسم/) as HTMLInputElement;
    // First attempt: blank display name -> blocked, no mutation.
    fireEvent.change(nameInput, { target: { value: '' } });
    fireEvent.click(saveButton());
    await waitFor(() => {
      expect(userPage.updateWithAudit).not.toHaveBeenCalled();
    });

    // Second attempt: valid -> the mutation runs.
    fireEvent.change(nameInput, { target: { value: 'sara updated' } });
    fireEvent.click(saveButton());
    await waitFor(() => {
      expect(userPage.updateWithAudit).toHaveBeenCalledTimes(1);
    });
    const payload = userPage.updateWithAudit.mock.calls[0]?.[1] as { displayName: string };
    expect(payload.displayName).toBe('sara updated');
  });

  it('the resolver is what blocks it: userFormSchema rejects the blank payload', async () => {
    // Direct proof that the schema the page attaches is the one doing the work,
    // independent of the component.
    const { userFormSchema } = await import('../../../schemas/userSchema');
    const result = userFormSchema.safeParse({ email: '', password: '', displayName: '', roleId: '' });
    expect(result.success).toBe(false);
    // And a valid payload passes, so the test above is not vacuous.
    const ok = userFormSchema.safeParse({
      email: 'new@example.com', password: 'longenough1', displayName: 'أحمد', roleId: 'role-1',
    });
    expect(ok.success).toBe(true);
  });
});
