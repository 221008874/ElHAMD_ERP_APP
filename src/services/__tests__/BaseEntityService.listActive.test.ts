import { vi, describe, it, expect, beforeEach } from 'vitest';

const state = vi.hoisted(() => ({ queryPaginated: vi.fn() }));

vi.mock('../BaseService', () => ({
  BaseService: class {
    collectionName = 'widgets';
    queryPaginated = (...args: unknown[]) => state.queryPaginated(...args);
  },
}));

const { BaseEntityService } = await import('../BaseEntityService');

class WidgetService extends BaseEntityService<{ id: string; name: string; isActive?: boolean }> {}

interface WhereConstraint {
  _field?: { segments?: string[] };
  _op?: string;
}

function constraintFields(constraints: unknown[]): string[] {
  return (constraints as WhereConstraint[]).map((c) => {
    const segments = c._field?.segments ?? [];
    return `${c._op ?? ''}:${segments.join('.')}`;
  });
}

let service: WidgetService;

beforeEach(() => {
  vi.clearAllMocks();
  state.queryPaginated.mockResolvedValue({ data: [], hasMore: false });
  service = new WidgetService();
});

describe('BaseEntityService.listActive', () => {
  it('excludes soft-deleted rows by default', async () => {
    await service.listActive();

    const [options] = state.queryPaginated.mock.calls[0] as [{ constraints: unknown[] }];
    expect(constraintFields(options.constraints)).toEqual(['==:deletedAt']);
  });

  it('honours includeInactive instead of silently returning the active set', async () => {
    await service.listActive({ includeInactive: true });

    const [options] = state.queryPaginated.mock.calls[0] as [{ constraints: unknown[] }];
    expect(options.constraints).toEqual([]);
  });

  it('keeps the search range when inactive rows are requested', async () => {
    await service.listActive({ includeInactive: true, search: 'ste', searchField: 'name' });

    const [options] = state.queryPaginated.mock.calls[0] as [{ constraints: unknown[] }];
    expect(constraintFields(options.constraints)).toEqual(['>=:name', '<=:name']);
  });

  it('still paginates, orders and bounds the page', async () => {
    await service.listActive({ includeInactive: true, pageSize: 5, orderByField: 'code' });

    const [options] = state.queryPaginated.mock.calls[0] as [
      { orderByField: string; limitCount: number },
    ];
    expect(options.orderByField).toBe('code');
    expect(options.limitCount).toBe(5);
  });
});
