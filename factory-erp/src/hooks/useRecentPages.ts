import { useEffect } from 'react';

/**
 * "Where was I?" memory for the command palette.
 *
 * Stored in localStorage, keyed by pathname, capped at six entries. The
 * palette lists these first when it opens with an empty query, which is the
 * common case: a clerk bounces between the same three or four pages all day
 * (invoices → stock → orders) and typing nothing should still put them one
 * Enter away.
 *
 * Every read/write is guarded: localStorage throws in private mode and in
 * some embedded webviews, and losing the recent list is never a reason to
 * break navigation.
 */
const STORAGE_KEY = 'elhamd-erp-recent-pages';
const LIMIT = 6;

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((v) => typeof v === 'string');
}

export function readRecentPages(): string[] {
  if (typeof window === 'undefined') return [];
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? '[]');
    return isStringArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function recordRecentPage(pathname: string): void {
  if (typeof window === 'undefined' || !pathname) return;
  const next = [pathname, ...readRecentPages().filter((p) => p !== pathname)].slice(0, LIMIT);
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Private mode / quota: the palette simply falls back to nav order.
  }
}

/** Records every in-app navigation so the command palette can lead with it. */
export function useRecordRecentPage(pathname: string): void {
  useEffect(() => {
    recordRecentPage(pathname);
  }, [pathname]);
}
