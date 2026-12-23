import { useEffect, useRef, useState } from 'react';
import { cn } from '../../lib/utils';

interface SearchInputProps {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  debounceMs?: number;
  className?: string;
}

export function SearchInput({
  value,
  onChange,
  placeholder = 'بحث...',
  debounceMs = 300,
  className,
}: SearchInputProps) {
  const [displayValue, setDisplayValue] = useState(value);
  const timeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const prevValueRef = useRef(value);

  // Sync displayValue with prop value when it changes externally
  useEffect(() => {
    if (prevValueRef.current !== value) {
      prevValueRef.current = value;
      setDisplayValue(value);
    }
  }, [value]);

  const handleChange = (nextValue: string) => {
    setDisplayValue(nextValue);
    if (timeoutRef.current) {
      clearTimeout(timeoutRef.current);
    }
    timeoutRef.current = setTimeout(() => {
      onChange(nextValue);
    }, debounceMs);
  };

  const handleClear = () => {
    setDisplayValue('');
    if (timeoutRef.current) clearTimeout(timeoutRef.current);
    onChange('');
  };

  useEffect(() => {
    return () => {
      if (timeoutRef.current) {
        clearTimeout(timeoutRef.current);
      }
    };
  }, []);

  return (
    <div className={cn('relative', className)}>
      <svg
        xmlns="http://www.w3.org/2000/svg"
        width="16"
        height="16"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
        className="absolute start-3 top-1/2 -translate-y-1/2 text-light-on-surface-variant dark:text-dark-on-surface-variant"
      >
        <circle cx="11" cy="11" r="8" />
        <path d="m21 21-4.3-4.3" />
      </svg>
      <input
        type="search"
        value={displayValue}
        onChange={(e) => handleChange(e.target.value)}
        onKeyDown={(e) => {
          // Enter means "search now": without this the typed query either
          // waited out the debounce or submitted the surrounding form and was
          // discarded.
          if (e.key !== 'Enter') return;
          e.preventDefault();
          if (timeoutRef.current) {
            clearTimeout(timeoutRef.current);
            timeoutRef.current = null;
          }
          onChange(displayValue);
        }}
        placeholder={placeholder}
        aria-label={placeholder}
        // `[&::-webkit-search-cancel-button]:appearance-none`: `type="search"`
        // renders the browser's OWN clear "×" in WebKit/Blink, so every field
        // with a value showed TWO stacked clear affordances on the same edge —
        // the unstyled native one on top of the styled button below.
        className="flex h-9 w-full rounded-warm border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest dark:bg-dark-surface-container ps-9 pe-9 py-2 text-sm ring-offset-background shadow-xs transition-colors placeholder:text-muted-foreground hover:border-ring/60 focus-visible:border-ring focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50 [&::-webkit-search-cancel-button]:appearance-none"
      />
      {displayValue && (
        <button
          type="button"
          onClick={handleClear}
          aria-label="مسح البحث"
          className="absolute end-2 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-warm text-light-on-surface-variant dark:text-dark-on-surface-variant hover:bg-light-surface-container dark:hover:bg-dark-surface-container-high hover:text-accent-foreground"
        >
          <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>
        </button>
      )}
    </div>
  );
}