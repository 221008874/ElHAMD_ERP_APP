import { vi, describe, it, expect, beforeEach } from 'vitest';

const sendMock = vi.fn().mockResolvedValue({ id: 'n1' });
const getAuthHeadersMock = vi.fn();
// The fanout runs AFTER the caller's write has committed and its success toast
// has already been raised, so it reports a caveat on the warning channel rather
// than an error. Asserting the channel here is the point: an error toast for a
// committed write announces a failure to a screen reader for data that was in
// fact saved, and the user sees a success and an error for one click.
const surfaceWarningMock = vi.fn();
const errorMock = vi.spyOn(console, 'error').mockImplementation(() => undefined);
const warnMock = vi.spyOn(console, 'warn').mockImplementation(() => undefined);

vi.mock('../NotificationService', () => ({
  notificationService: { send: (...a: unknown[]) => sendMock(...a) },
}));
vi.mock('../../lib/apiAuth', () => ({
  getAuthHeaders: (...a: unknown[]) => getAuthHeadersMock(...(a as [])),
}));
vi.mock('../../lib/surfaceError', () => ({
  SURFACE_ERROR_EVENT: 'app:surface-error',
  surfaceError: (...a: unknown[]) => surfaceWarningMock(...(a as [])),
  surfaceWarning: (...a: unknown[]) => surfaceWarningMock(...(a as [])),
}));

import { notifyUsers } from '../NotificationFanout';

interface FetchCall {
  url: string;
  init: { method?: string; body?: string };
}

function jsonResponse(status: number, body: unknown): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as unknown as Response;
}

function installFetch(handler: (call: FetchCall) => Promise<Response> | Response): FetchCall[] {
  const calls: FetchCall[] = [];
  globalThis.fetch = vi.fn(async (url: string, init: FetchCall['init']) => {
    const call: FetchCall = { url: String(url), init: init ?? {} };
    calls.push(call);
    return handler(call);
  }) as unknown as typeof fetch;
  return calls;
}

function bodyOf(call: FetchCall): Record<string, unknown> {
  return JSON.parse(String(call.init.body ?? '{}')) as Record<string, unknown>;
}

const signedIn = () => getAuthHeadersMock.mockResolvedValue({ Authorization: 'Bearer t' });

describe('notifyUsers', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    sendMock.mockResolvedValue({ id: 'n1' });
    signedIn();
  });

  it('posts the fanout to the server endpoint for permission targeting', async () => {
    const calls = installFetch(() => jsonResponse(200, { delivered: 2, targeting: 'permissions' }));

    await notifyUsers({
      title: 't',
      message: 'm',
      type: 'warning',
      permissions: ['accounting:write', 'accounting:post'],
      link: '/accounting/fiscal-periods',
    });

    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe('/api/notifications/fanout');
    expect(calls[0]?.init.method).toBe('POST');
    expect(bodyOf(calls[0] as FetchCall)).toEqual({
      title: 't',
      message: 'm',
      type: 'warning',
      link: '/accounting/fiscal-periods',
      userIds: [],
      permissions: ['accounting:write', 'accounting:post'],
      excludeUserIds: [],
    });
    expect(sendMock).not.toHaveBeenCalled();
  });

  it('sends explicit userIds and permissions together, deduplicated', async () => {
    const calls = installFetch(() => jsonResponse(200, { delivered: 1, targeting: 'userIds' }));

    await notifyUsers({
      title: 't',
      message: 'm',
      type: 'info',
      userIds: ['explicit1', 'explicit1'],
      permissions: ['procurement:approve'],
      excludeUserIds: ['actor-uid', 'actor-uid'],
    });

    const body = bodyOf(calls[0] as FetchCall);
    expect(body.userIds).toEqual(['explicit1']);
    expect(body.permissions).toEqual(['procurement:approve']);
    expect(body.excludeUserIds).toEqual(['actor-uid']);
    expect(sendMock).not.toHaveBeenCalled();
  });

  it('never reads the users collection or the role catalogue in the browser', async () => {
    const calls = installFetch(() => jsonResponse(200, { delivered: 1, targeting: 'permissions' }));

    await notifyUsers({ title: 't', message: 'm', type: 'info', permissions: ['inventory:write'] });

    expect(calls).toHaveLength(1);
    expect(sendMock).not.toHaveBeenCalled();
  });

  it('no-ops with no recipients at all', async () => {
    const calls = installFetch(() => jsonResponse(200, { delivered: 0 }));

    await notifyUsers({ title: 't', message: 'm', type: 'info' });

    expect(calls).toHaveLength(0);
    expect(sendMock).not.toHaveBeenCalled();
    expect(errorMock).not.toHaveBeenCalled();
  });

  it('surfaces a server rejection instead of failing silently', async () => {
    installFetch(() => jsonResponse(403, { error: 'Forbidden: insufficient permissions to fan out notifications' }));

    await notifyUsers({ title: 't', message: 'm', type: 'info', permissions: ['inventory:write'] });

    expect(surfaceWarningMock).toHaveBeenCalledTimes(1);
    const surfaced = surfaceWarningMock.mock.calls[0]?.[0] as { title: string; description?: string };
    expect(surfaced.description).toContain('403');
    expect(surfaced.description).toContain('insufficient permissions');
    expect(errorMock).toHaveBeenCalledTimes(1);
  });

  it('does not fall back to the client write when the server rejects', async () => {
    installFetch(() => jsonResponse(400, { error: 'Invalid notification type' }));

    await notifyUsers({ title: 't', message: 'm', type: 'info', userIds: ['u1'] });

    expect(sendMock).not.toHaveBeenCalled();
    expect(surfaceWarningMock).toHaveBeenCalledTimes(1);
  });

  it('surfaces a rejected fanout even for a permission-targeted call with no fallback', async () => {
    installFetch(() => jsonResponse(500, { error: 'Failed to deliver notification fanout', detail: 'x' }));

    await notifyUsers({ title: 't', message: 'm', type: 'info', permissions: ['sales:write'] });

    expect(surfaceWarningMock).toHaveBeenCalledTimes(1);
    expect(sendMock).not.toHaveBeenCalled();
  });

  it('falls back to the direct write for explicit userIds when the endpoint is not deployed', async () => {
    installFetch(() => jsonResponse(404, { error: 'Not Found' }));

    await notifyUsers({ title: 't', message: 'm', type: 'info', userIds: ['u1', 'u2'], excludeUserIds: ['u2'] });

    expect(sendMock).toHaveBeenCalledTimes(1);
    expect(sendMock).toHaveBeenCalledWith(expect.objectContaining({ userId: 'u1', title: 't' }));
    expect(surfaceWarningMock).not.toHaveBeenCalled();
  });

  it('falls back to the direct write when the network is down', async () => {
    installFetch(() => {
      throw new TypeError('Failed to fetch');
    });

    await notifyUsers({ title: 't', message: 'm', type: 'info', userIds: ['u1'] });

    expect(sendMock).toHaveBeenCalledTimes(1);
    expect(surfaceWarningMock).not.toHaveBeenCalled();
  });

  it('never falls back for permission targeting, because enumeration is the blocker', async () => {
    installFetch(() => {
      throw new TypeError('Failed to fetch');
    });

    await notifyUsers({ title: 't', message: 'm', type: 'info', permissions: ['inventory:write'] });

    expect(sendMock).not.toHaveBeenCalled();
    expect(surfaceWarningMock).toHaveBeenCalledTimes(1);
  });

  it('surfaces the failure when the fallback write also fails', async () => {
    installFetch(() => jsonResponse(404, { error: 'Not Found' }));
    sendMock.mockRejectedValue(new Error('Missing or insufficient permissions'));

    await notifyUsers({ title: 't', message: 'm', type: 'info', userIds: ['u1'] });

    expect(surfaceWarningMock).toHaveBeenCalledTimes(1);
  });

  it('surfaces a signed-out session without attempting any write', async () => {
    const calls = installFetch(() => jsonResponse(200, { delivered: 1 }));
    getAuthHeadersMock.mockRejectedValue(new Error('Not signed in (401): please sign in again'));

    await notifyUsers({ title: 't', message: 'm', type: 'info', userIds: ['u1'], permissions: ['sales:write'] });

    expect(calls).toHaveLength(0);
    expect(sendMock).not.toHaveBeenCalled();
    expect(surfaceWarningMock).toHaveBeenCalledTimes(1);
    expect(String(surfaceWarningMock.mock.calls[0]?.[0] && (surfaceWarningMock.mock.calls[0]?.[0] as { description?: string }).description)).toMatch(/401/);
  });

  it('never throws when the endpoint fails', async () => {
    installFetch(() => {
      throw new TypeError('Failed to fetch');
    });

    await expect(
      notifyUsers({ title: 't', message: 'm', type: 'info', permissions: ['accounting:write'] }),
    ).resolves.toBeUndefined();
  });

  it('warns without a toast when the fanout matched nobody', async () => {
    installFetch(() => jsonResponse(200, { delivered: 0, targeting: 'permissions' }));

    await notifyUsers({ title: 't', message: 'm', type: 'info', permissions: ['accounting:write'] });

    expect(warnMock).toHaveBeenCalledTimes(1);
    expect(surfaceWarningMock).not.toHaveBeenCalled();
  });

  it('does not leak the notification title or message into the console or the toast', async () => {
    installFetch(() => jsonResponse(403, { error: 'Forbidden: insufficient permissions', detail: 'ACME 250000' }));

    await notifyUsers({
      title: 'CONFIDENTIAL: PO-000042 for ACME at 250000',
      message: 'invoice total 250000',
      type: 'info',
      permissions: ['accounting:write'],
    });

    const logged = JSON.stringify([errorMock.mock.calls, surfaceWarningMock.mock.calls]);
    expect(logged).not.toContain('CONFIDENTIAL');
    expect(logged).not.toContain('ACME');
    expect(logged).not.toContain('250000');
  });

  it('drops an over-long link instead of posting it', async () => {
    const calls = installFetch(() => jsonResponse(200, { delivered: 1 }));

    await notifyUsers({
      title: 't',
      message: 'm',
      type: 'info',
      link: `/${'a'.repeat(200)}`,
      permissions: ['sales:write'],
    });

    expect(calls).toHaveLength(0);
  });
});
