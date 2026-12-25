import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import { axe, toHaveNoViolations } from 'jest-axe';
import { SearchInput } from './SearchInput';
import { describe, test, beforeEach, afterEach, vi } from 'vitest';
import '@testing-library/jest-dom';

expect.extend(toHaveNoViolations);

beforeEach(() => {
  cleanup();
  vi.useRealTimers();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('SearchInput accessibility', () => {
  test('passes axe checks', async () => {
    const { container } = render(<SearchInput value="" onChange={vi.fn()} />);
    const results = await axe(container);
    expect(results).toHaveNoViolations();
  });

  test('input has an accessible name from the placeholder', () => {
    render(<SearchInput value="" onChange={vi.fn()} placeholder="بحث في المنتجات..." />);
    expect(
      screen.getByRole('searchbox', { name: 'بحث في المنتجات...' }),
    ).toBeInTheDocument();
  });

  test('clear button appears and clears the field', () => {
    vi.useFakeTimers();
    const onChange = vi.fn();
    render(<SearchInput value="" onChange={onChange} debounceMs={300} />);
    const input = screen.getByRole('searchbox');
    fireEvent.change(input, { target: { value: 'حديد' } });
    const clear = screen.getByRole('button', { name: 'مسح البحث' });
    expect(clear).toBeInTheDocument();
    fireEvent.click(clear);
    expect(screen.queryByRole('button', { name: 'مسح البحث' })).not.toBeInTheDocument();
    expect(onChange).toHaveBeenCalledWith('');
  });

  test('debounces change notifications', () => {
    vi.useFakeTimers();
    const onChange = vi.fn();
    render(<SearchInput value="" onChange={onChange} debounceMs={300} />);
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'صلب' } });
    expect(onChange).not.toHaveBeenCalled();
    vi.advanceTimersByTime(300);
    expect(onChange).toHaveBeenCalledWith('صلب');
  });

  test('the browser native clear affordance is suppressed', () => {
    const { container } = render(<SearchInput value="" onChange={vi.fn()} />);
    // `type="search"` renders WebKit/Blink's own clear "×", so every field with
    // a value showed TWO stacked clear affordances on the same edge — the
    // unstyled native one on top of the styled button below.
    const input = container.querySelector('input')!;
    expect(input.getAttribute('type')).toBe('search');
    expect(input.className).toContain('[&::-webkit-search-cancel-button]:appearance-none');
  });

  test('the custom clear button is still the only clear affordance', () => {
    render(<SearchInput value="حديد" onChange={vi.fn()} />);
    expect(screen.getAllByRole('button', { name: 'مسح البحث' })).toHaveLength(1);
  });

  test('Enter searches immediately instead of waiting out the debounce', () => {
    vi.useFakeTimers();
    const onChange = vi.fn();
    render(<SearchInput value="" onChange={onChange} debounceMs={5000} />);
    const input = screen.getByRole('searchbox');
    fireEvent.change(input, { target: { value: 'صلب' } });
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onChange).toHaveBeenCalledWith('صلب');
    // The pending debounce was cancelled, so the value is not delivered twice.
    vi.advanceTimersByTime(5000);
    expect(onChange).toHaveBeenCalledTimes(1);
  });
});
