export interface SurfaceErrorDetail {
  title: string;
  description?: string;
}

export const SURFACE_ERROR_EVENT = 'app:surface-error';

export function surfaceError(detail: SurfaceErrorDetail): void {
  if (typeof window === 'undefined') return;
  if (!detail?.title) return;
  window.dispatchEvent(new CustomEvent<SurfaceErrorDetail>(SURFACE_ERROR_EVENT, { detail }));
}
