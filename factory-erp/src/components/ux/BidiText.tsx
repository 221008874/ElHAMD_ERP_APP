import { Fragment } from 'react';
import { splitBidiRuns } from './bidiRuns';

/**
 * Renders `text` with every machine token isolated, so an LTR identifier keeps
 * its own order and position inside an RTL sentence.
 *
 * Without it, an option line like `PO-000002 · ١٠ أصناف` — a Latin token, a
 * neutral ` · ` separator, then Arabic prose — is reordered by the bidi
 * algorithm and renders as `١٠ PO-000002 · أصناف`, attaching the count to the
 * wrong token. See `./bidiRuns` for the full explanation.
 *
 * `textContent` is unchanged — only the ORDER is — so accessibility, search and
 * every text assertion keep working. A string with no machine token renders as
 * plain text with no extra elements at all.
 */
export function BidiText({ text }: { text?: string | null }) {
  // Callers pass data-derived strings; a missing one must render as empty text
  // rather than crash the whole screen (splitBidiRuns reads text.length).
  const value = text ?? '';
  const runs = splitBidiRuns(value);
  if (!runs.some((r) => r.machine)) return <>{value}</>;
  return (
    <>
      {runs.map((r, i) =>
        r.machine ? (
          <bdi key={i} dir="ltr">
            {r.text}
          </bdi>
        ) : (
          <Fragment key={i}>{r.text}</Fragment>
        ),
      )}
    </>
  );
}
