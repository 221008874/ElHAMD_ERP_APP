import { forwardRef, useEffect, useId, useMemo, useRef, useState } from 'react';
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
   * chosen — the placeholder it is named by is replaced by the selection — so
   * screen-reader and automation users cannot identify it at all.
   */
  ariaLabel?: string;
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
      ...rest
    },
    ref,
  ) => {
    const autoId = useId();
    const selectId = id ?? label?.toLowerCase().replace(/\s+/g, '-') ?? `select-${autoId}`;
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

    // Close on outside click.
    useEffect(() => {
      if (!open) return;
      const onPointerDown = (e: PointerEvent) => {
        if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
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

    return (
      <div ref={containerRef} className="relative space-y-1">
        {label && (
          <label htmlFor={buttonId} className="text-sm font-medium leading-none">
            {label}
          </label>
        )}
        <button
          type="button"
          id={buttonId}
          aria-haspopup="listbox"
          aria-expanded={open}
          aria-controls={listboxId}
          aria-label={label ? undefined : ariaLabel ?? placeholder}
          disabled={disabled}
          onClick={togglePicker}
          onKeyDown={onButtonKeyDown}
          className={cn(
            'flex h-9 w-full items-center justify-between gap-2 rounded-md border bg-background px-3 py-2 text-sm ring-offset-background shadow-xs transition-colors',
            'hover:border-ring/60',
            'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:border-ring',
            'disabled:cursor-not-allowed disabled:opacity-50',
            error ? 'border-destructive focus-visible:ring-destructive/40' : 'border-input',
            className,
          )}
        >
          <span className={cn('min-w-0 flex-1 truncate text-start', !selected && 'text-muted-foreground')}>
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
            className="shrink-0 text-muted-foreground"
          >
            <path d="m6 9 6 6 6-6" />
          </svg>
        </button>

        {open && !disabled && (
          <div className="absolute inset-x-0 top-full z-50 mt-1 overflow-hidden rounded-md border bg-popover text-popover-foreground shadow-md">
            <div className="border-b bg-background p-2" onClick={(e) => e.stopPropagation()}>
              <span id={searchLabelId} className="sr-only">بحث</span>
              <input
                ref={searchRef}
                value={query}
                onChange={(e) => onSearchInput(e.target.value)}
                onKeyDown={onSearchKeyDown}
                placeholder="بحث بالاسم أو الكود..."
                aria-labelledby={searchLabelId}
                className="flex h-8 w-full rounded-md border border-input bg-background px-3 py-1 text-sm ring-offset-background placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              />
            </div>
            <ul role="listbox" id={listboxId} aria-labelledby={searchLabelId} className="max-h-64 overflow-auto p-1">
              {filtered.length === 0 && (
                <li aria-disabled="true" className="px-3 py-4 text-center text-sm text-muted-foreground">
                  لا توجد نتائج مطابقة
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
                      'flex cursor-pointer flex-col gap-0.5 rounded-sm px-3 py-2 text-sm',
                      isActive && 'bg-accent text-accent-foreground',
                    )}
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      <span className={cn('min-w-0 flex-1 truncate font-medium', o.value === '' && 'font-normal text-muted-foreground')}>
                        {o.label}
                      </span>
                      {o.code && (
                        <span className="shrink-0 font-mono text-xs text-muted-foreground">{o.code}</span>
                      )}
                      {isSelected && (
                        <span aria-hidden="true" className="shrink-0 text-primary">✓</span>
                      )}
                    </span>
                    {o.secondary && (
                      <span className="truncate text-xs text-muted-foreground">{o.secondary}</span>
                    )}
                  </li>
                );
              })}
            </ul>
          </div>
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
          <p role="alert" className="text-sm text-destructive">{error}</p>
        )}
      </div>
    );
  },
);

SelectField.displayName = 'SelectField';
