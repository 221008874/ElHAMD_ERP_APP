import { describe, expect, it } from 'vitest';
import { orderGuidance, type OrderGuidanceInput } from '../orderGuidance';

const base: OrderGuidanceInput = {
  status: 'pending',
  createdBy: 'creator-1',
  currentUserId: 'approver-1',
  canApprove: true,
  canRunInventoryStep: true,
  canCompleteOrder: true,
  remainingQuantity: 10,
};

describe('orderGuidance', () => {
  it('pending: names the two-person control for the order creator, even with approve', () => {
    const g = orderGuidance({ ...base, currentUserId: 'creator-1' });
    expect(g.tone).toBe('waiting');
    expect(g.message).toMatch(/أنشأته بنفسك/);
  });

  it('pending: explains the missing permission instead of only hiding the button', () => {
    const g = orderGuidance({ ...base, canApprove: false });
    expect(g.tone).toBe('waiting');
    expect(g.message).toMatch(/اعتماد الإنتاج/);
  });

  it('pending: an approver is told approval does not start execution', () => {
    const g = orderGuidance(base);
    expect(g.tone).toBe('action');
    expect(g.message).toMatch(/لا يبدأ التنفيذ/);
  });

  it('approved: explains that starting needs inventory write as well', () => {
    const g = orderGuidance({ ...base, status: 'approved', canRunInventoryStep: false });
    expect(g.tone).toBe('waiting');
    expect(g.message).toMatch(/كتابة المخزون/);
  });

  it('approved: tells the operator what starting does', () => {
    const g = orderGuidance({ ...base, status: 'approved' });
    expect(g.tone).toBe('action');
    expect(g.message).toMatch(/حجز|يُحجز|سيُحجز/);
  });

  it('processing: offers completion, the remaining quantity and the posting consequence', () => {
    const g = orderGuidance({ ...base, status: 'processing' });
    expect(g.tone).toBe('action');
    expect(g.message).toContain('10');
    expect(g.message).toMatch(/التكاليف/);
  });

  it('processing: without accounting permissions, points at short-close/cancel and says why', () => {
    const g = orderGuidance({ ...base, status: 'processing', canCompleteOrder: false });
    expect(g.tone).toBe('waiting');
    expect(g.message).toMatch(/الإغلاق المبكر/);
    expect(g.message).toMatch(/المحاسبة/);
  });

  it('processing: without inventory write, explains that every operation is unavailable', () => {
    const g = orderGuidance({
      ...base, status: 'processing', canRunInventoryStep: false, canCompleteOrder: false,
    });
    expect(g.tone).toBe('waiting');
    expect(g.message).toMatch(/كتابة المخزون/);
  });

  it('partially completed is treated like processing', () => {
    expect(orderGuidance({ ...base, status: 'partially_completed' }).tone).toBe(
      orderGuidance({ ...base, status: 'processing' }).tone,
    );
  });

  it('completed: distinguishes a short close from a full run', () => {
    expect(orderGuidance({ ...base, status: 'completed', shortClosed: true }).message).toMatch(/مبكراً/);
    expect(orderGuidance({ ...base, status: 'completed' }).message).toMatch(/اكتمل/);
    expect(orderGuidance({ ...base, status: 'completed' }).tone).toBe('done');
  });

  it('cancelled: says the record stays for audit', () => {
    const g = orderGuidance({ ...base, status: 'cancelled' });
    expect(g.tone).toBe('done');
    expect(g.message).toMatch(/تدقيق/);
  });
});
