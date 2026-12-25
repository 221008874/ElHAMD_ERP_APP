import { vi, describe, it, expect, beforeEach } from 'vitest';

const state = vi.hoisted(() => ({
  getById: vi.fn(),
  getDocRef: vi.fn(),
  requirePermission: vi.fn(),
  resolveAuthContext: vi.fn(),
  runBusinessTransaction: vi.fn(),
  ctxGet: vi.fn(),
  ctxSet: vi.fn(),
}));

vi.mock('../BaseService', () => ({
  BaseService: class {
    collectionName: string;
    constructor(collectionName: string) {
      this.collectionName = collectionName;
    }
    getById = (...args: unknown[]) => state.getById(...args);
    getDocRef = (...args: unknown[]) => state.getDocRef(...args);
    query = vi.fn();
    getAll = vi.fn();
  },
}));

vi.mock('../AuthorizationService', () => ({
  AuthorizationService: {
    requirePermission: (...args: unknown[]) => state.requirePermission(...args),
    resolveAuthContext: (...args: unknown[]) => state.resolveAuthContext(...args),
  },
}));

vi.mock('../TransactionContext', () => ({
  runBusinessTransaction: (...args: unknown[]) => state.runBusinessTransaction(...args),
}));

vi.mock('../../lib/firebase', () => ({ db: {}, auth: {} }));

const { settingsService } = await import('../SettingsService');

const GENERAL_REF = { path: 'settings/general', id: 'general' };

function existingSnapshot(data: Record<string, unknown>) {
  return { id: 'general', exists: () => true, data: () => data };
}

function missingSnapshot() {
  return { id: 'general', exists: () => false, data: () => undefined };
}

beforeEach(() => {
  vi.clearAllMocks();
  state.getDocRef.mockReturnValue(GENERAL_REF);
  state.requirePermission.mockResolvedValue({ userId: 'user-1' });
  state.resolveAuthContext.mockResolvedValue({ userId: 'user-1', userEmail: 'user@example.com' });
  state.runBusinessTransaction.mockImplementation(async (options: {
    operation: (ctx: unknown) => Promise<unknown>;
  }) =>
    options.operation({
      get: (...args: unknown[]) => state.ctxGet(...args),
      set: (...args: unknown[]) => state.ctxSet(...args),
    }),
  );
});

describe('SettingsService.saveGeneralSettings', () => {
  it('requires settings:write before touching the singleton', async () => {
    state.requirePermission.mockRejectedValue(new Error('Forbidden: insufficient permissions'));
    state.getById.mockResolvedValue(null);

    await expect(settingsService.saveGeneralSettings({ companyName: 'ACME' })).rejects.toThrow(/Forbidden/);

    expect(state.requirePermission).toHaveBeenCalledWith('settings:write');
    expect(state.runBusinessTransaction).not.toHaveBeenCalled();
  });

  it('creates the singleton on first save, inside one transaction with its audit entry', async () => {
    state.ctxGet.mockResolvedValue(missingSnapshot());
    state.getById.mockResolvedValue({ id: 'general', companyName: 'ACME' });

    const result = await settingsService.saveGeneralSettings({ companyName: 'ACME' });

    expect(result).toMatchObject({ companyName: 'ACME' });
    const [options] = state.runBusinessTransaction.mock.calls[0] as [
      {
        operation: (ctx: {
          get: unknown;
          set: (ref: unknown, data: Record<string, unknown>) => void;
        }) => Promise<unknown>;
        audit: { action: string; resource: string; resourceId: string; metadata: (r: unknown) => Record<string, unknown> };
      },
    ];
    await options.operation({ get: state.ctxGet, set: state.ctxSet });

    expect(state.ctxSet).toHaveBeenCalledWith(
      GENERAL_REF,
      expect.objectContaining({ companyName: 'ACME', updatedBy: 'user-1' }),
    );
    expect(options.audit.action).toBe('GENERAL_SETTINGS_SAVED');
    expect(options.audit.resource).toBe('settings');
    expect(options.audit.resourceId).toBe('general');
  });

  it('merges into the existing singleton instead of replacing it', async () => {
    state.ctxGet.mockResolvedValue(
      existingSnapshot({ companyName: 'ACME', taxId: '300', defaultWarehouseId: 'WH-1' }),
    );
    state.getById.mockResolvedValue({ id: 'general', companyName: 'ACME2', taxId: '300' });

    await settingsService.saveGeneralSettings({ companyName: 'ACME2' });

    const [, written] = state.ctxSet.mock.calls[0] as [unknown, Record<string, unknown>];
    expect(written).toMatchObject({ companyName: 'ACME2', taxId: '300', defaultWarehouseId: 'WH-1' });
  });

  it('defaults the company name on a first save that omits it', async () => {
    state.ctxGet.mockResolvedValue(missingSnapshot());
    state.getById.mockResolvedValue({ id: 'general', companyName: 'ELHAMD ERP' });

    await settingsService.saveGeneralSettings({ contactPhone: '0100' });

    const [, written] = state.ctxSet.mock.calls[0] as [unknown, Record<string, unknown>];
    expect(written).toMatchObject({ companyName: 'ELHAMD ERP', contactPhone: '0100' });
  });

  it('stamps updatedAt and strips undefined values Firestore would reject', async () => {
    state.ctxGet.mockResolvedValue(existingSnapshot({ companyName: 'ACME' }));
    state.getById.mockResolvedValue({ id: 'general', companyName: 'ACME' });

    await settingsService.saveGeneralSettings({ companyName: 'ACME', companyNameEn: undefined });

    const [, written] = state.ctxSet.mock.calls[0] as [unknown, Record<string, unknown>];
    expect('companyNameEn' in written).toBe(false);
    expect(written.updatedAt).toBeDefined();
    expect(typeof (written.updatedAt as { isEqual?: unknown }).isEqual).toBe('function');
  });

  it('does not report success when the refreshed document is missing', async () => {
    state.ctxGet.mockResolvedValue(existingSnapshot({ companyName: 'ACME' }));
    state.getById.mockResolvedValue(null);

    await expect(settingsService.saveGeneralSettings({ companyName: 'ACME' })).rejects.toThrow(
      'Settings update failed',
    );
  });

  it('refuses the deprecated currency field: Accounting Settings is its only home', async () => {
    state.ctxGet.mockResolvedValue(existingSnapshot({ companyName: 'ACME' }));

    await expect(settingsService.saveGeneralSettings({ currency: 'EGP' })).rejects.toThrow(
      /إعدادات المحاسبة/,
    );
    expect(state.ctxSet).not.toHaveBeenCalled();
  });

  it('validates the app-wide policy fields at the service boundary', async () => {
    state.ctxGet.mockResolvedValue(existingSnapshot({ companyName: 'ACME' }));

    await expect(settingsService.saveGeneralSettings({ allowNegativeStock: 'yes' as never }))
      .rejects.toThrow(/الكميات السالبة/);
    await expect(settingsService.saveGeneralSettings({ expiryAlertDays: 999 }))
      .rejects.toThrow(/0-365/);
    await expect(settingsService.saveGeneralSettings({ cycleCountDays: { A: 0 } }))
      .rejects.toThrow(/1-3650/);
    expect(state.ctxSet).not.toHaveBeenCalled();
  });

  it('refuses a default warehouse that does not exist', async () => {
    state.ctxGet.mockResolvedValue(existingSnapshot({ companyName: 'ACME' }));
    state.getById.mockResolvedValue(null);

    await expect(settingsService.saveGeneralSettings({ defaultWarehouseId: 'wh-gone' }))
      .rejects.toThrow(/المخزن الافتراضي/);
    expect(state.ctxSet).not.toHaveBeenCalled();
  });
});
