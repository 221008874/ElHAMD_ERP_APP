import type { ReactNode } from 'react';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_EXPIRY_ALERT_DAYS,
  useCompanyIdentity,
  useDefaultWarehouseId,
  useExpiryAlertDays,
} from './useGeneralSettings';

const { getGeneralSettings } = vi.hoisted(() => ({ getGeneralSettings: vi.fn() }));

vi.mock('../services/SettingsService', () => ({
  settingsService: { getGeneralSettings },
}));

/** Fresh QueryClient per render so cache never bleeds between cases. */
function renderWithSettings<T>(hook: () => T) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return renderHook(hook, {
    wrapper: ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  });
}

afterEach(() => {
  vi.clearAllMocks();
});

describe('useExpiryAlertDays', () => {
  it('falls back to the default grace period when settings were never saved', async () => {
    getGeneralSettings.mockResolvedValue(null);
    const { result } = renderWithSettings(() => useExpiryAlertDays());
    await waitFor(() => expect(getGeneralSettings).toHaveBeenCalled());
    expect(result.current).toBe(DEFAULT_EXPIRY_ALERT_DAYS);
  });

  it('returns the configured grace period', async () => {
    getGeneralSettings.mockResolvedValue({ id: 'general', companyName: 'X', expiryAlertDays: 45 });
    const { result } = renderWithSettings(() => useExpiryAlertDays());
    await waitFor(() => expect(result.current).toBe(45));
  });

  it('falls back when the stored value is invalid', async () => {
    getGeneralSettings.mockResolvedValue({
      id: 'general',
      companyName: 'X',
      expiryAlertDays: -5,
      defaultWarehouseId: 'wh-9',
    });
    const { result } = renderWithSettings(() => ({
      days: useExpiryAlertDays(),
      wh: useDefaultWarehouseId(),
    }));
    // The warehouse proves the document actually loaded; expiry still falls back.
    await waitFor(() => expect(result.current.wh).toBe('wh-9'));
    expect(result.current.days).toBe(DEFAULT_EXPIRY_ALERT_DAYS);
  });
});

describe('useDefaultWarehouseId', () => {
  it('returns the configured warehouse id', async () => {
    getGeneralSettings.mockResolvedValue({ id: 'general', companyName: 'X', defaultWarehouseId: 'wh-1' });
    const { result } = renderWithSettings(() => useDefaultWarehouseId());
    await waitFor(() => expect(result.current).toBe('wh-1'));
  });

  it('is undefined when unset or blank', async () => {
    getGeneralSettings.mockResolvedValue({ id: 'general', companyName: 'X', defaultWarehouseId: '' });
    const { result } = renderWithSettings(() => ({
      wh: useDefaultWarehouseId(),
      company: useCompanyIdentity(),
    }));
    await waitFor(() => expect(result.current.company?.companyName).toBe('X'));
    expect(result.current.wh).toBeUndefined();
  });
});

describe('useCompanyIdentity', () => {
  it('returns null when the settings document does not exist', async () => {
    getGeneralSettings.mockResolvedValue(null);
    const { result } = renderWithSettings(() => useCompanyIdentity());
    await waitFor(() => expect(getGeneralSettings).toHaveBeenCalled());
    expect(result.current).toBeNull();
  });

  it('returns the stored document', async () => {
    getGeneralSettings.mockResolvedValue({ id: 'general', companyName: 'ELHAMD ERP', taxId: '300123' });
    const { result } = renderWithSettings(() => useCompanyIdentity());
    await waitFor(() => expect(result.current?.companyName).toBe('ELHAMD ERP'));
    expect(result.current?.taxId).toBe('300123');
  });
});
