import { useCallback, useState } from 'react';
import { useSearchParams } from 'react-router-dom';

/**
 * Drop-in replacement for `useState(false)` driving a create `FormDialog`.
 *
 * While the page URL carries `?create=1` (e.g. from the quick-create FAB or
 * the dashboard) the dialog reports open — the same as if the user had
 * pressed the page's own "create" button. Deriving openness from the param
 * (instead of syncing it in an effect) also covers same-page FAB navigation,
 * which remounts nothing. Closing the dialog removes the query param
 * (replace, so the Back button is not polluted), which closes both halves.
 *
 * Edit flows are unaffected: they open the dialog explicitly via the setter
 * with their editing entity already selected.
 */
export function useCreateQueryParam(): [boolean, (open: boolean) => void] {
  const [searchParams, setSearchParams] = useSearchParams();
  const [manualOpen, setManualOpen] = useState(false);
  const requested = searchParams.get('create') === '1';
  const open = requested || manualOpen;

  const setOpenAndClean = useCallback(
    (next: boolean) => {
      setManualOpen(next);
      if (!next) {
        setSearchParams(
          (prev) => {
            if (!prev.has('create')) return prev;
            const cleaned = new URLSearchParams(prev);
            cleaned.delete('create');
            return cleaned;
          },
          { replace: true },
        );
      }
    },
    [setSearchParams],
  );

  return [open, setOpenAndClean];
}
