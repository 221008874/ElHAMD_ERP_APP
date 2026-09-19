import { vi, describe, it, expect, beforeEach } from 'vitest';

const sendMock = vi.fn().mockResolvedValue({ id: 'n1' });
const listActiveMock = vi.fn();
const getAllRolesMock = vi.fn();

vi.mock('../UsersService', () => ({
  usersService: { listActive: (...a: unknown[]) => listActiveMock(...a) },
}));
vi.mock('../RolesService', () => ({
  rolesService: { getAllRoles: (...a: unknown[]) => getAllRolesMock(...a) },
}));
vi.mock('../NotificationService', () => ({
  notificationService: { send: (...a: unknown[]) => sendMock(...a) },
}));

import { notifyUsers } from '../NotificationFanout';

describe('notifyUsers', () => {
  beforeEach(() => {
    sendMock.mockClear();
    listActiveMock.mockReset();
    getAllRolesMock.mockReset();
  });

  it('sends directly to explicit userIds, honoring excludes and dedup', async () => {
    await notifyUsers({
      title: 't',
      message: 'm',
      type: 'info',
      userIds: ['u1', 'u2', 'u1'],
      excludeUserIds: ['u2'],
    });
    expect(sendMock).toHaveBeenCalledTimes(1);
    expect(sendMock).toHaveBeenCalledWith(expect.objectContaining({ userId: 'u1', title: 't' }));
  });

  it('resolves permission targets through roles', async () => {
    listActiveMock.mockResolvedValue({
      data: [
        { id: 'acct1', roleId: 'r-acct' },
        { id: 'sales1', roleId: 'r-sales' },
        { id: 'none1', roleId: 'r-none' },
      ],
    });
    getAllRolesMock.mockResolvedValue([
      { id: 'r-acct', permissions: ['accounting:write'] },
      { id: 'r-sales', permissions: ['sales:write'] },
      { id: 'r-none', permissions: [] },
    ]);
    await notifyUsers({ title: 't', message: 'm', type: 'warning', permissions: ['accounting:write'] });
    expect(sendMock).toHaveBeenCalledTimes(1);
    expect(sendMock).toHaveBeenCalledWith(expect.objectContaining({ userId: 'acct1', type: 'warning' }));
  });

  it('never throws when a downstream service fails', async () => {
    listActiveMock.mockRejectedValue(new Error('roles down'));
    await expect(
      notifyUsers({ title: 't', message: 'm', type: 'info', permissions: ['accounting:write'] }),
    ).resolves.toBeUndefined();
    expect(sendMock).not.toHaveBeenCalled();
  });

  it('no-ops with no recipients at all', async () => {
    await notifyUsers({ title: 't', message: 'm', type: 'info' });
    expect(sendMock).not.toHaveBeenCalled();
    expect(listActiveMock).not.toHaveBeenCalled();
  });
});
