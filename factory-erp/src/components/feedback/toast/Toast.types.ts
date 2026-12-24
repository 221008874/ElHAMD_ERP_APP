export type ToastType = 'success' | 'error' | 'info' | 'warning';

export interface Toast {
  id: string;
  type: ToastType;
  title: string;
  description?: string;
  duration?: number;
  /**
   * Optional "next step" (the page that unblocks the refused action), rendered
   * as a link under the message. See `src/lib/errorAction.ts` for how it is
   * resolved when a caller does not pass one explicitly.
   */
  action?: import('../../../types/errors').ErrorAction;
  /**
   * How many times this identical toast has been raised while it is still on
   * screen. `1` means "not repeated".
   *
   * This exists because a single page mounts many queries: `GoodsReceiptsPage`
   * fires eight, and the global `QueryCache.onError` raises a toast for EVERY
   * rejection. When the account is missing a broad permission they all fail
   * identically, so the user got a column of six byte-identical toasts covering
   * a third of the screen — six failures that are actually one condition, told
   * six times. Collapsing them into one row with a count says "this happened six
   * times" instead of "there are six different problems".
   */
  count?: number;
  /**
   * True once the exit animation has started. A repeat arriving in the 300ms
   * window must NOT be folded into this toast — it would reset the dismiss
   * timer on a toast that is already fading, and the new failure would vanish
   * with it. The provider appends instead.
   */
  exiting?: boolean;
}

export interface ToastContextValue {
  toast: (props: Omit<Toast, 'id'>) => void;
  dismiss: (id: string) => void;
  dismissAll: () => void;
}
