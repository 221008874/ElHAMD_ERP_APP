import { forwardRef, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { BidiText } from '../ux/BidiText';
import { createPortal } from 'react-dom';
import { cn } from '../../lib/utils';
import { matchesOptionQuery, optionHaystack, type SelectOption } from '../../lib/selectLabels';

export type { SelectOption } from '../../lib/selectLabels';

interface SelectFieldProps extends Omit<React.SelectHTMLAttributes<HTMLSelectElement>, 'children' | 'size'> {
  label?: string;
  error?: string;
  options: SelectOption[];
  placeholder?: string;
  onSearchChange?: (term: string) => void;
  /**
   * Accessible name for pickers rendered without a visible `label` (compact form
   * rows). Without it such a control has NO accessible name once a value is
   * chosen — the only other thing that could name it is its collapsed value,
   * which the selection REPLACES — so screen-reader and automation users cannot
   * identify it at all.
   */
  ariaLabel?: string;
  /**
   * The option list was truncated by the server-side page limit (see
   * `referencePicker`). When true the listbox says so, so a capped list is never
   * mistaken for a complete one. `false`/omitted means the list is complete.
   */
  hasMore?: boolean;
  /**
   * The option list is still being fetched.
   *
   * The listbox used to decide its empty row from `options.length` alone, so a
   * dropdown opened while its query was in flight — or after that query FAILED —
   * said "لا توجد عناصر لعرضها" ("no items to display"). That is the worst
   * possible answer in both cases: it reports "this collection is empty" for
   * "I have not looked yet", and a missing index or a denied permission became
   * indistinguishable from a genuinely empty collection. Pass the query's
   * `isLoading` / `isPending` here and the three states render separately.
   */
  loading?: boolean;
  /**
   * The option list failed to load. Shown instead of the empty row, because the
   * honest message is the reason, not "nothing to show".
   */
  loadError?: string;
  /**
   * Why the list is legitimately empty. Defaults to the generic
   * "لا توجد عناصر لعرضها"; override it where emptiness is itself informative —
   * e.g. a purchase-order picker fed only `sent` / `partially_received` orders
   * should say so, or the clerk assumes the orders do not exist.
   */
  emptyMessage?: string;
  /**
   * Extra classes for the TRIGGER BUTTON (padding/size/alignment tweaks).
   *
   * `className` used to be merged into the trigger too, which is the defect
   * this prop exists to end: call sites passing native-input classes
   * (`px-3 py-1.5 …`, `AuditLogsPage`) OVERRODE the trigger's `h-9`/`h-10` and
   * produced a ~34px control sitting beside a 40px one in the same toolbar row.
   * `className` now goes to the CONTAINER; use `triggerClassName` when you
   * really do mean the button.
   */
  triggerClassName?: string;
  /**
   * Helper text under the control. Mirrors the `TextField` prop of the same
   * name so a form can explain a picker the same way it explains an input;
   * hidden while `error` is shown, because the error replaces it.
   */
  hint?: string;
}

function toSyntheticEvent(name: string | undefined, value: string) {
  return {
    target: { name: name ?? '', value },
    type: 'change',
  } as unknown as React.ChangeEvent<HTMLSelectElement>;
}

function toBlurEvent(name: string | undefined, value: string) {
  return {
    target: { name: name ?? '', value },
    type: 'blur',
  } as unknown as React.FocusEvent<HTMLSelectElement>;
}

/**
 * Searchable rich dropdown. Renders each option on up to two lines:
 * primary business name/title (+ code badge) and a contextual secondary
 * line. The collapsed button always shows the human-readable primary text
 * with the code — never a bare identifier.
 *
 * Backward compatible with the old native `<select>` API: same props
 * (`value`/`onChange`, `name`, `required`, `disabled`, `placeholder`,
 * `{...register('field')}`), and a hidden native `<select>` (ref-attached)
 * keeps react-hook-form registration and form submission working.
 */
export const SelectField = forwardRef<HTMLSelectElement, SelectFieldProps>(
  (
    {
      label,
      error,
      options,
      placeholder,
      className,
      id,
      name,
      value,
      defaultValue,
      onChange,
      onBlur,
      onSearchChange,
      disabled,
      required,
      ariaLabel,
      hasMore = false,
      loading = false,
      loadError,
      emptyMessage,
      triggerClassName,
      hint,
      ...rest
    },
    ref,
  ) => {
    const autoId = useId();
    /*
      The id used to be `id ?? label?.toLowerCase().replace(/\s+/g,'-') ?? …` —
      derived from the LABEL TEXT. Any form with two pickers sharing an Arabic
      label (two "الكمية" inputs, a "المنتج" picker repeated per line item)
      produced DUPLICATE DOM ids, so both `<label htmlFor>` pointed at the same
      trigger and the second picker was unlabelled. `useId()` is unique per
      instance and stable across renders; an explicit `id` prop still wins,
      which keeps every call site that passes one working.
    */
const selectId = id ?? `select-${autoId}`;
    // The trigger keeps the `${id}-button` suffix because THIS component renders
    // its own `<label htmlFor={buttonId}>` against it (asserted by
    // SelectField.test.tsx, "should have proper label association"). A wrapper
    // that renders `<label htmlFor={id}>` therefore does NOT match the trigger —
    // such wrappers must pass `ariaLabel`, as AccountingSettingsPage now does.
    const buttonId = `${selectId}-button`;
    const listboxId = `${selectId}-listbox`;
    const searchLabelId = `${selectId}-search-label`;

  const isControlled = value !== undefined;
  const [internalValue, setInternalValue] = useState<string>(
    (value as string | undefined) ?? (defaultValue as string | undefined) ?? '',
  );
  const currentValue = (isControlled ? (value as string | undefined) : internalValue) ?? '';

  // Programmatic form prefill (e.g. default-warehouse via form.reset) lands in
  // react-hook-form state; RHF then writes it to the hidden native select's DOM
  // value shortly after registration — but this component's display state never
  // learns of it, leaving the trigger on the placeholder while the form holds a
  // value. Poll a few frames after mount and adopt the registered element's
  // value once it appears; a user's own choice (internalValue) always wins.
  // The hidden select is looked up inside our own container because register()
  // may hand us a callback ref, so ref.current is not reliably reachable.
  useEffect(() => {
    if (isControlled) return;
    let frames = 0;
    let raf = 0;
    const tick = () => {
      const el = containerRef.current?.querySelector('select') ?? null;
      const domVal = el ? el.value : '';
      if (domVal) {
        setInternalValue((prev) => prev || domVal);
        return;
      }
      if (frames++ < 20) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [isControlled]);

    const [open, setOpen] = useState(false);
    const [query, setQuery] = useState('');
    const [activeValue, setActiveValue] = useState<string | null>(null);

    const containerRef = useRef<HTMLDivElement>(null);
    const searchRef = useRef<HTMLInputElement>(null);
    // The open listbox, and the measured geometry used to place it.
    const panelRef = useRef<HTMLDivElement>(null);
    const [panelStyle, setPanelStyle] = useState<CSSProperties | null>(null);
    const [portalTarget, setPortalTarget] = useState<HTMLElement | null>(null);

    /**
     * Where the listbox is portalled to.
     *
     * Inside a dialog, the nearest `[role="dialog"]` ancestor is used rather than
     * `document.body`. Both are needed and they are not interchangeable:
     *
     *  - Escaping the dialog BODY is what fixes the clipping. `FormDialog` renders
     *    its form in `min-h-0 flex-1 overflow-y-auto`, and a `position: absolute`
     *    descendant is clipped by that scroller, so a picker near the bottom of a
     *    long form had its option list sliced off with no way to reach the lower
     *    rows. `position: fixed` ignores overflow entirely, so re-parenting
     *    anywhere outside the scroller solves it.
     *  - Re-parenting to `document.body` would NOT be safe, because the dialog
     *    carries `aria-modal="true"`. Assistive technology treats everything
     *    outside a modal dialog as inert, so a listbox living on `body` would be
     *    invisible to a screen-reader user while remaining visible to everyone
     *    else. Keeping the panel inside the dialog element preserves the
     *    accessibility tree.
     *
     * Outside a dialog there is no such constraint, so `body` is used.
     */
    const resolvePortalTarget = useCallback((): HTMLElement => {
      const trigger = containerRef.current?.querySelector<HTMLElement>('button');
      return trigger?.closest<HTMLElement>('[role="dialog"]') ?? document.body;
    }, []);

    const selected = useMemo(
      () => options.find((o) => o.value === currentValue) ?? null,
      [options, currentValue],
    );

    const filtered = useMemo(() => {
      const q = query.trim();
      if (!q) return options;
      return options.filter((o) => matchesOptionQuery(optionHaystack(o), q));
    }, [options, query]);

    // Keep the active descendant inside the filtered list.
    useEffect(() => {
      if (!open) return;
      if (filtered.length === 0) {
        setActiveValue(null);
        return;
      }
      setActiveValue((prev) => {
        if (prev && filtered.some((o) => o.value === prev)) return prev;
        const sel = filtered.find((o) => o.value === currentValue);
        return (sel ?? filtered[0])!.value;
      });
    }, [open, query, filtered, currentValue]);

    // Autofocus search on open.
    useEffect(() => {
      if (open) {
        const t = window.setTimeout(() => searchRef.current?.focus(), 0);
        return () => window.clearTimeout(t);
      }
    }, [open ]);

    // Position the portalled listbox against the trigger.
    //
    // The listbox used to be `absolute` inside this container, which meant any
    // ancestor with `overflow-y: auto` clipped it — and `FormDialog`'s body is
    // exactly that (`min-h-0 flex-1 overflow-y-auto`). In a create/edit dialog
    // the product, supplier and customer pickers sit in a scrolling form, so a
    // field near the bottom had its option list sliced off at the form edge with
    // no way to reach the lower rows. 27 pages render a SelectField inside a
    // FormDialog, several of them with seven or more pickers in one form.
    //
    // Rendering into a portal at `position: fixed` escapes every scroll
    // container. `useLayoutEffect` measures before paint so the panel never
    // visibly jumps into place.
    const reposition = useCallback(() => {
      const trigger = containerRef.current?.querySelector<HTMLElement>('button');
      if (!trigger) return;
      const r = trigger.getBoundingClientRect();
      // Flip above the trigger when there is not enough room below, so the list
      // is never pushed off the bottom of the viewport.
      const spaceBelow = window.innerHeight - r.bottom;
      const flip = spaceBelow < 260 && r.top > spaceBelow;
      const maxHeight = Math.max(160, Math.min(320, flip ? r.top - 16 : spaceBelow - 16));
      const EDGE = 8;
      // Never narrower than a readable option row: a 256px trigger used to
      // force long account names to truncate after ~20 characters. The panel
      // may be wider than its trigger, but never wider than the viewport.
      const width = Math.min(Math.max(r.width, 320), window.innerWidth - EDGE * 2);
      // Grow toward the trigger's inline end: align right edges in RTL and
      // left edges in LTR, then clamp into the viewport.
      const rtl = window.getComputedStyle(trigger).direction === 'rtl';
      const preferredLeft = rtl ? r.right - width : r.left;
      const left = Math.max(EDGE, Math.min(preferredLeft, window.innerWidth - width - EDGE));
      setPanelStyle({
        position: 'fixed',
        top: flip ? undefined : r.bottom + 4,
        bottom: flip ? window.innerHeight - r.top + 4 : undefined,
        left,
        width,
        maxHeight,
      });
    }, []);

    useLayoutEffect(() => {
      if (!open) {
        setPanelStyle(null);
        setPortalTarget(null);
        return;
      }
      setPortalTarget(resolvePortalTarget());
      reposition();
      // Capture phase so scrolling ANY ancestor (the dialog body) updates the
      // position, not just the window.
      window.addEventListener('scroll', reposition, true);
      window.addEventListener('resize', reposition);
      return () => {
        window.removeEventListener('scroll', reposition, true);
        window.removeEventListener('resize', reposition);
      };
    }, [open, reposition, resolvePortalTarget]);

    // Close on outside click. The panel lives in a portal, so it is no longer a
    // DOM descendant of `containerRef` and must be tested separately — otherwise
    // every click on an option read as "outside" and closed the list before the
    // selection was applied.
    useEffect(() => {
      if (!open) return;
      const onPointerDown = (e: PointerEvent) => {
        const target = e.target as Node;
        const inTrigger = containerRef.current?.contains(target);
        const inPanel = panelRef.current?.contains(target);
        if (!inTrigger && !inPanel) {
          setOpen(false);
          onBlur?.(toBlurEvent(name, currentValue));
        }
      };
      document.addEventListener('pointerdown', onPointerDown);
      return () => document.removeEventListener('pointerdown', onPointerDown);
    }, [open, name, currentValue, onBlur]);

    const choose = (next: string) => {
      if (!isControlled) setInternalValue(next);
      onChange?.(toSyntheticEvent(name, next));
      setOpen(false);
      onBlur?.(toBlurEvent(name, next));
    };

    const openPicker = () => {
      setQuery('');
      onSearchChange?.('');
      setOpen(true);
    };

    const togglePicker = () => {
      if (disabled) return;
      if (open) setOpen(false);
      else openPicker();
    };

    const onSearchInput = (value: string) => {
      setQuery(value);
      onSearchChange?.(value);
    };

    const moveActive = (dir: 1 | -1) => {
      if (filtered.length === 0) return;
      const idx = filtered.findIndex((o) => o.value === activeValue);
      const nextIdx = idx < 0 ? (dir === 1 ? 0 : filtered.length - 1) : (idx + dir + filtered.length) % filtered.length;
      const next = filtered[nextIdx]!;
      setActiveValue(next.value);
      document.getElementById(`${listboxId}-${next.value || 'empty'}`)?.scrollIntoView({ block: 'nearest' });
    };

    const onButtonKeyDown = (e: React.KeyboardEvent) => {
      if (e.key === 'ArrowDown' || e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        openPicker();
      }
    };

    const onSearchKeyDown = (e: React.KeyboardEvent) => {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        moveActive(1);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        moveActive(-1);
      } else if (e.key === 'Enter') {
        e.preventDefault();
        if (activeValue !== null) choose(activeValue);
        else if (filtered.length > 0) choose(filtered[0]!.value);
      } else if (e.key === 'Escape') {
        e.preventDefault();
        // Escape belongs to the OPEN PICKER, not to whatever encloses it. A
        // create dialog listens for Escape on `document` to discard itself
        // (FormDialog), so without stopPropagation a user dismissing the option
        // list silently threw away every field they had already filled.
        e.stopPropagation();
        setOpen(false);
        onBlur?.(toBlurEvent(name, currentValue));
      }
    };

    const collapsed = selected
      ? selected.code
        ? `${selected.label} · ${selected.code}`
        : selected.label
      : '';

    /*
      Stable accessible name for a picker with no visible `label`.

      Previously: `aria-label={label ? undefined : ariaLabel ?? placeholder}`.
      That left a real gap — the compact filter pickers
      (`InspectionsPage`, `NcrsPage`, `CapasPage`, `WorkOrdersPage`,
      `AssetsPage`, `AuditLogsPage`) pass no `label`, no `ariaLabel` and often
      no `placeholder`, so the trigger was named ONLY by its own content, which
      is exactly the collapsed value — the string the selection replaces. The
      control therefore had a different (and after choosing, a value-shaped)
      accessible name, and none at all when it was empty.

      The fallback is a last resort only: an explicit `ariaLabel` wins, then the
      placeholder (a stable, caller-authored string), and only if the caller
      supplied neither does this component supply a generic name. A visible
      `label` still wins outright so it is never shadowed by an aria-label.
    */
    const fallbackName = ariaLabel ?? placeholder ?? 'قائمة اختيار';

    return (
      // `className` lands HERE (the container), not on the trigger button — see
      // `triggerClassName` in the prop docs. `min-w-0` lets the container shrink
      // inside a flex row so a wide picker beside a button cannot force the row
      // wider than its parent.
      <div ref={containerRef} className={cn('relative min-w-0 space-y-1', className)}>
        {/* `leading-snug`, not `leading-none`: line-height 1 clips Arabic
            descenders (ر، و، ي) and stacked diacritics. */}
        {label && (
          <label htmlFor={buttonId} className="text-sm font-medium leading-snug">
            {label}
          </label>
        )}
        <button
          type="button"
          id={buttonId}
          aria-haspopup="listbox"
          aria-expanded={open}
          aria-controls={listboxId}
          aria-label={label ? undefined : fallbackName}
          disabled={disabled}
          onClick={togglePicker}
          onKeyDown={onButtonKeyDown}
          className={cn(
            // `h-10` (40px) to match every other form control and the dialog's
            // own `h-10` buttons; it was `h-9`.
            'flex h-10 w-full items-center justify-between gap-2 rounded-warm border border-light-outline-variant bg-light-surface-container-lowest px-3 py-2 font-warm-body text-warm-body-md text-light-on-surface shadow-xs transition-colors',
            'hover:border-light-primary/60 dark:hover:border-dark-primary/60',
            'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary focus-visible:ring-offset-2 focus-visible:border-light-primary dark:focus-visible:ring-dark-primary dark:focus-visible:border-dark-primary',
            'disabled:cursor-not-allowed disabled:opacity-50',
            'dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface',
            error ? 'border-light-error focus-visible:ring-light-error/40 dark:border-dark-error' : '',
            triggerClassName,
          )}
        >
          {/* `title`: the collapsed value is `truncate`d, and it is a
              product/supplier/customer NAME — the whole point of the
              human-first label rule in `src/lib/selectLabels.ts`. Without
              `title` a long name was silently ellipsised and unrecoverable. */}
          <span
            title={selected ? collapsed : (placeholder ?? '')}
            className={cn('min-w-0 flex-1 truncate text-start', !selected && 'text-light-on-surface-variant dark:text-dark-on-surface-variant')}
          >
            {selected ? collapsed : (placeholder ?? '')}
          </span>
          <svg
            aria-hidden="true"
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            className="shrink-0 text-light-on-surface-variant dark:text-dark-on-surface-variant"
          >
            <path d="m6 9 6 6 6-6" />
          </svg>
        </button>

        {/*
          Portalled to document.body and positioned `fixed` against the trigger
          (see `reposition` above). This is what stops the list being clipped by
          a scrolling dialog body. z-[60] sits above the dialogs' z-50.
        */}
        {open && !disabled && panelStyle && portalTarget && createPortal(
          <div
            ref={panelRef}
            style={panelStyle}
            className="z-[60] flex flex-col overflow-hidden rounded-warm-md border border-light-outline-variant bg-light-surface-container-lowest font-warm-body text-light-on-surface shadow-lg outline-none dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface"
          >
            <div className="border-b border-light-outline-variant bg-light-surface-container-low p-2 dark:border-dark-outline-variant dark:bg-dark-surface-container-high" onClick={(e) => e.stopPropagation()}>
              <span id={searchLabelId} className="sr-only">بحث</span>
              <input
                ref={searchRef}
                value={query}
                onChange={(e) => onSearchInput(e.target.value)}
                onKeyDown={onSearchKeyDown}
                placeholder="بحث بالاسم أو الكود..."
                aria-labelledby={searchLabelId}
                className="flex h-8 w-full rounded-warm border border-light-outline-variant bg-light-surface-container-lowest px-3 py-1 font-warm-body text-warm-body-sm text-light-on-surface placeholder:text-light-on-surface-variant focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface dark:placeholder:text-dark-on-surface-variant dark:focus-visible:ring-dark-primary"
              />
            </div>
            {/* The list itself scrolls; the panel's maxHeight is set inline by
                `reposition` so the whole panel (search box included) fits the
                space available above or below the trigger.

                `aria-activedescendant`: ArrowDown/ArrowUp moved a `bg-light-surface-container dark:bg-dark-surface-container-high`
                highlight, but the listbox itself never said what was
                highlighted, so a keyboard (or screen-reader) user pressing
                ArrowDown got silence and had no way to know which option Enter
                would pick. Each option already carries the id this points at
                (`${listboxId}-${value}`). */}
            <ul
              role="listbox"
              id={listboxId}
              aria-labelledby={searchLabelId}
              aria-busy={loading || undefined}
              aria-activedescendant={
                activeValue !== null ? `${listboxId}-${activeValue || 'empty'}` : undefined
              }
              className="min-h-0 flex-1 overflow-auto p-1"
            >
              {/*
                Three DISTINCT states, because collapsing them into one is what
                made a still-loading (or failed) dropdown claim the collection was
                empty. Order matters: a search over a loaded list is the only case
                where "no matching results" is the true answer, so it wins over a
                caller-supplied emptyMessage.
              */}
              {loading ? (
                <li
                  aria-disabled="true"
                  className="px-3 py-4 text-center font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant"
                >
                  جاري تحميل العناصر…
                </li>
              ) : loadError ? (
                <li
                  aria-disabled="true"
                  className="px-3 py-4 text-center font-warm-body text-warm-body-sm text-light-error dark:text-dark-error"
                >
                  تعذّر تحميل العناصر: {loadError}
                </li>
              ) : filtered.length === 0 ? (
                <li
                  aria-disabled="true"
                  className="px-3 py-4 text-center font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant"
                >
                  {query
                    ? 'لا توجد نتائج مطابقة'
                    : (emptyMessage ?? 'لا توجد عناصر لعرضها')}
                </li>
              ) : null}
              {/*
                `referencePicker` caps a page at 25 and reports `hasMore`, and
                its own docblock states it is "never silently truncated" — but
                this component had no way to receive that flag, so a 500-product
                dropdown showed 25 rows and gave the user no indication that 475
                more existed. Server-side range search still finds a record by
                typing, so this is specifically about the scroll-only path.
              */}
              {hasMore && filtered.length > 0 && (
                <li aria-disabled="true" className="px-3 py-2 text-center font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  يُعرض أول {filtered.length} عنصر فقط — استخدم البحث للوصول إلى بقية العناصر.
                </li>
              )}
              {filtered.map((o) => {
                const isActive = o.value === activeValue;
                const isSelected = o.value === currentValue;
                return (
                  <li
                    key={o.value || `empty-${o.label}`}
                    id={`${listboxId}-${o.value || 'empty'}`}
                    role="option"
                    aria-selected={isSelected}
                    onClick={() => choose(o.value)}
                    onMouseEnter={() => setActiveValue(o.value)}
                    className={cn(
                      'flex cursor-pointer flex-col gap-0.5 rounded-warm px-3 py-2 font-warm-body text-warm-body-md text-light-on-surface transition-colors dark:text-dark-on-surface',
                      isActive && 'bg-light-surface-container dark:bg-dark-surface-container-high',
                    )}
                  >
                    <span className="flex min-w-0 items-start gap-2">
                      {/* Two lines instead of one: the old `truncate` cut a
                          long Arabic account/product name after ~20 chars and
                          the rest was unrecoverable on touch. The title keeps
                          the full text on hover, and the clamp still bounds
                          the row height. */}
                      <span
                        className={cn('min-w-0 flex-1 line-clamp-2 font-medium leading-snug', o.value === '' && 'font-normal text-light-on-surface-variant dark:text-dark-on-surface-variant')}
                        title={o.label}
                      >
                        <BidiText text={o.label} />
                      </span>
                      {/*
                        The code badge NEVER gets to crowd out the name. It used
                        to be `shrink-0` with no width bound, so a long code
                        (e.g. a warehouse code that embeds the warehouse name)
                        consumed the whole row and the human-readable label was
                        clamped to `FIX4 ...` while the identifier stayed fully
                        visible. The label is the primary meaning; the code is
                        audit context. `max-w-[40%]` guarantees the label keeps
                        at least 60% of the row, and `truncate` + `title` keeps
                        a long code recoverable on hover instead of pushing the
                        name out. `min-w-0` is required for truncation inside a
                        flex item.
                      */}
                      {o.code && (
                        <span
                          className="min-w-0 max-w-[40%] shrink truncate text-end font-warm-mono text-warm-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant"
                          title={o.code}
                        >
                          <BidiText text={o.code} />
                        </span>
                      )}
                      {isSelected && (
                        <span aria-hidden="true" className="shrink-0 text-light-primary dark:text-dark-primary">✓</span>
                      )}
                    </span>
                    {o.secondary && (
                      <span
                        className="truncate font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant"
                        title={o.secondary}
                      >
                        <BidiText text={o.secondary} />
                      </span>
                    )}
                  </li>
                );
              })}
            </ul>
          </div>,
          portalTarget,
        )}

        {/* Hidden native select keeps react-hook-form registration + form submit working. */}
        <select
          ref={ref}
          id={`${selectId}-native`}
          name={name}
          value={currentValue}
          required={required}
          disabled={disabled}
          onChange={() => {}}
          tabIndex={-1}
          aria-hidden="true"
          className="sr-only"
          {...rest}
        >
          <option value="">{placeholder ?? ''}</option>
          {options.map((o) => (
            <option key={o.value || `empty-${o.label}`} value={o.value}>
              {o.code ? `${o.label} · ${o.code}` : o.label}
            </option>
          ))}
        </select>

        {error && (
          <p role="alert" className="font-warm-body text-warm-body-sm text-light-error dark:text-dark-error">{error}</p>
        )}
        {hint && !error && (
          <p className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">{hint}</p>
        )}
      </div>
    );
  },
);

SelectField.displayName = 'SelectField';
