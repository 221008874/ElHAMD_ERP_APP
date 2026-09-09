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
});
