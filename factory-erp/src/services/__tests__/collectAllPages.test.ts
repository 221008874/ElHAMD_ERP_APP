import { describe, it, expect, vi } from 'vitest';

vi.mock('../../lib/firebase', () => ({ db: {}, auth: {}, default: {} }));

const { collectAllPages } = await import('../BaseService');

describe('collectAllPages', () => {
  it('reads every page in cursor order', async () => {
    const fetchPage = vi.fn(async (cursor: unknown) => (
      cursor === 'c1'
        ? { data: ['c'], hasMore: false }
        : { data: ['a', 'b'], hasMore: true, lastCursor: 'c1' }
    ));

    const result = await collectAllPages(fetchPage);

    expect(result).toEqual({ rows: ['a', 'b', 'c'], complete: true });
    expect(fetchPage).toHaveBeenNthCalledWith(1, undefined);
    expect(fetchPage).toHaveBeenNthCalledWith(2, 'c1');
  });

  it('stops at the page cap and reports the result as incomplete', async () => {
    let index = 0;
    const fetchPage = vi.fn(async () => ({ data: [index++], hasMore: true, lastCursor: `c${index}` }));

    const result = await collectAllPages(fetchPage, { maxPages: 3 });

    expect(result.rows).toEqual([0, 1, 2]);
    expect(result.complete).toBe(false);
    expect(fetchPage).toHaveBeenCalledTimes(3);
  });

  it('treats a page with no cursor as the last one even when it claims more', async () => {
    const fetchPage = vi.fn(async () => ({ data: ['x'], hasMore: true }));
    expect(await collectAllPages(fetchPage)).toEqual({ rows: ['x'], complete: true });
  });
});
