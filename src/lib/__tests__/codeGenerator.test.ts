import { describe, it, expect } from 'vitest';
import { codeTakenMessage, isCodeTakenError, nextCode } from '../codeGenerator';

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

describe('code collision reporting', () => {
  // The auto-generated code is a suggestion derived from the codes currently on
  // screen, so it is stale whenever the list page has not loaded yet (or the
  // highest code lives on another page). A stale suggestion collides on save,
  // and the create form has to recognise that rejection and attach it to the
  // code field — otherwise the user is left with a dialog that silently refused
  // to save and a toast that disappeared four seconds later.
  it('recognises the message the service raises', () => {
    expect(isCodeTakenError(new Error('Warehouse code "WH-001" is already in use'))).toBe(true);
    expect(isCodeTakenError(new Error('Supplier code "SUP-001" is already in use'))).toBe(true);
    expect(isCodeTakenError(new Error('Customer code "CUS-001" is already in use'))).toBe(true);
  });

  it('keeps the service message and the form test from drifting apart', () => {
    for (const label of ['Warehouse', 'Supplier', 'Customer', 'Product', 'Location']) {
      expect(isCodeTakenError(new Error(codeTakenMessage(label, 'X-001')))).toBe(true);
    }
  });

  it('does not mistake any other backend failure for a code collision', () => {
    expect(isCodeTakenError(new Error('PERMISSION_DENIED: Missing or insufficient permissions'))).toBe(false);
    expect(isCodeTakenError(new Error('Failed to create accounting journal entry'))).toBe(false);
    expect(isCodeTakenError(new Error('name is required'))).toBe(false);
    expect(isCodeTakenError(new Error('code cannot be changed'))).toBe(false);
    expect(isCodeTakenError(undefined)).toBe(false);
    expect(isCodeTakenError(null)).toBe(false);
    expect(isCodeTakenError('unrelated failure')).toBe(false);
  });

  it('names the code that collided so the operator knows what to change', () => {
    expect(codeTakenMessage('Warehouse', 'WH-001')).toContain('WH-001');
  });
});
