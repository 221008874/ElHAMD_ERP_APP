import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { surfaceError, translateError, SURFACE_ERROR_EVENT, type SurfaceErrorDetail } from './surfaceError';

/**
 * Internal service errors are written in English (they are also read in logs
 * and asserted verbatim by tests) and were rendered straight into the Arabic UI
 * by the global MutationCache/QueryCache handlers. That leaked internal
 * identifiers — `AuthorizationService` throws "Role document 'QpWWjAnT3…' not
 * found" — to end users and told an Arabic-speaking clerk nothing.
 */
describe('translateError', () => {
  it('maps the missing-role error without leaking the role id', () => {
    const ar = translateError("Role document 'QpWWjAnT3J1XpVlNMoOf' not found");
    expect(ar).toBeTruthy();
    // The whole point: the internal document id must not reach the user.
    expect(ar).not.toContain('QpWWjAnT3J1XpVlNMoOf');
    // ...and it must actually be Arabic, not the English string again.
    expect(ar).not.toMatch(/[A-Za-z]{4,}/);
  });

  it('maps every message the service layer is known to throw', () => {
    const cases = [
      "Role document 'x' not found",
      'User has no role assignment',
      "Role 'x' is deactivated",
      'create refused: the acting user could not be resolved for this write',
      'Missing or insufficient permissions. (permission-denied)',
      'The query requires an index. (failed-precondition)',
      'The query requires a composite index. (not-indexed)',
      'backend-unavailable',
      'deadline-exceeded',
    ];
    for (const msg of cases) {
      const ar = translateError(msg);
      expect(ar, `no Arabic mapping for: ${msg}`).toBeTruthy();
      expect(ar).not.toMatch(/permission-denied|failed-precondition|not-indexed/);
    }
  });

  it('returns null for an unrecognised error so the raw text is kept', () => {
    // An unrecognised message is more useful to the user (and to support) than
    // a generic "something went wrong", so unknown errors must not be swallowed
    // by a blanket fallback.
    expect(translateError('Some brand new failure nobody has seen')).toBeNull();
  });
});

describe('surfaceError', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('dispatches the Arabic translation for a known error', () => {
    const seen: SurfaceErrorDetail[] = [];
    const spy = vi.fn((e: Event) => seen.push((e as CustomEvent<SurfaceErrorDetail>).detail));
    window.addEventListener(SURFACE_ERROR_EVENT, spy);

    surfaceError({ title: 'تعذّر إتمام العملية', description: "Role document 'abc123' not found" });
    window.removeEventListener(SURFACE_ERROR_EVENT, spy);

    expect(seen).toHaveLength(1);
    expect(seen[0]!.description).toBeTruthy();
    expect(seen[0]!.description).not.toContain('abc123');
    expect(seen[0]!.title).toBe('تعذّر إتمام العملية');
  });

  it('keeps the original text for an unrecognised error', () => {
    const seen: SurfaceErrorDetail[] = [];
    const spy = vi.fn((e: Event) => seen.push((e as CustomEvent<SurfaceErrorDetail>).detail));
    window.addEventListener(SURFACE_ERROR_EVENT, spy);

    surfaceError({ title: 'خطأ', description: 'an unmapped internal failure' });
    window.removeEventListener(SURFACE_ERROR_EVENT, spy);

    expect(seen[0]!.description).toBe('an unmapped internal failure');
  });

  it('preserves the title verbatim and does not mutate the caller object', () => {
    const seen: SurfaceErrorDetail[] = [];
    const spy = vi.fn((e: Event) => seen.push((e as CustomEvent<SurfaceErrorDetail>).detail));
    window.addEventListener(SURFACE_ERROR_EVENT, spy);

    const detail = { title: 'عنوان', description: "Role document 'zzz' not found" };
    surfaceError(detail);
    window.removeEventListener(SURFACE_ERROR_EVENT, spy);

    // The caller's object must be untouched — several call sites build it
    // inline and some reuse it for logging.
    expect(detail.description).toBe("Role document 'zzz' not found");
    expect(seen[0]!.description).not.toBe(detail.description);
  });

  it('is a no-op without a title', () => {
    const spy = vi.fn();
    window.addEventListener(SURFACE_ERROR_EVENT, spy);
    surfaceError({ title: '' });
    window.removeEventListener(SURFACE_ERROR_EVENT, spy);
    expect(spy).not.toHaveBeenCalled();
  });

  it('handles a missing description', () => {
    const seen: SurfaceErrorDetail[] = [];
    const spy = vi.fn((e: Event) => seen.push((e as CustomEvent<SurfaceErrorDetail>).detail));
    window.addEventListener(SURFACE_ERROR_EVENT, spy);
    surfaceError({ title: 'فقط العنوان' });
    window.removeEventListener(SURFACE_ERROR_EVENT, spy);
    expect(seen[0]!.description).toBeUndefined();
  });
});
