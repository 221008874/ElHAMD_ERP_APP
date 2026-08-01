import { describe, it, expect } from 'vitest';
import { nextCode } from '../codeGenerator';

describe('nextCode', () => {
  it('generates the first code when list is empty', () => {
    expect(nextCode([], { prefix: 'PRD' })).toBe('PRD-001');
  });

  it('increments the max numeric suffix', () => {
    expect(nextCode(['PRD-001', 'PRD-002', 'PRD-005'], { prefix: 'PRD' })).toBe('PRD-006');
  });

  it('ignores non-matching codes', () => {
    expect(nextCode(['SUP-003', 'PRD-001', 'PRD-007'], { prefix: 'PRD' })).toBe('PRD-008');
  });

  it('ignores undefined and null entries', () => {
    expect(nextCode([undefined, 'PRD-010', null], { prefix: 'PRD' })).toBe('PRD-011');
  });

  it('supports a custom pad width', () => {
    expect(nextCode([], { prefix: 'LOT', pad: 4 })).toBe('LOT-0001');
  });

  it('escapes regex-special prefix characters', () => {
    expect(nextCode(['W.C-001'], { prefix: 'W.C' })).toBe('W.C-002');
  });
});
