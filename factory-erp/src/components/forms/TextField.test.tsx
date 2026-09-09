import { render, screen, cleanup } from '@testing-library/react';
import { axe, toHaveNoViolations } from 'jest-axe';
import { TextField } from './TextField';
import { describe, test, beforeEach, afterEach } from 'vitest';
import '@testing-library/jest-dom';

expect.extend(toHaveNoViolations);

beforeEach(() => {
  cleanup();
});

afterEach(() => {
  cleanup();
});

describe('TextField accessibility', () => {
  test('should pass accessibility checks with label', async () => {
    const { container } = render(<TextField id="test-field-1" label="Test Field" />);
    const input = container.querySelector('input') as HTMLInputElement;
    const results = await axe(input);
    expect(results).toHaveNoViolations();
  });

  test('should pass accessibility checks with error message', async () => {
    const { container } = render(<TextField id="test-field-2" label="Test Field" error="This is required" />);
    const input = container.querySelector('input') as HTMLInputElement;
    const results = await axe(input);
    expect(results).toHaveNoViolations();
  });

  test('should announce error state to screen readers', () => {
    render(<TextField id="test-field-3" label="Test Field" error="This is required" />);
    const errorMessage = screen.getByText('This is required');
    expect(errorMessage).toBeInTheDocument();
    expect(errorMessage).toHaveAttribute('role', 'alert');
  });

  test('should have proper label association', () => {
    const { container } = render(<TextField id="test-field-4" label="Test Field" />);
    const input = container.querySelector('input') as HTMLInputElement;
    expect(input).toHaveAttribute('id');
    expect(screen.getByLabelText('Test Field')).toBe(input);
  });

  test('should show disabled state properly', async () => {
    const { container } = render(<TextField id="test-field-5" label="Test Field" disabled />);
    const input = container.querySelector('input') as HTMLInputElement;
    expect(input).toBeDisabled();
    const results = await axe(input);
    expect(results).toHaveNoViolations();
  });

  test('should show required state properly', async () => {
    const { container } = render(<TextField id="test-field-6" label="Test Field" required />);
    const input = container.querySelector('input') as HTMLInputElement;
    expect(input).toBeRequired();
    const results = await axe(input);
    expect(results).toHaveNoViolations();
  });
});