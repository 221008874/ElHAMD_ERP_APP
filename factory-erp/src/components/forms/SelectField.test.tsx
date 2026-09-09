import { render, screen, cleanup } from '@testing-library/react';
import { axe, toHaveNoViolations } from 'jest-axe';
import { SelectField } from './SelectField';
import { describe, test, beforeEach, afterEach } from 'vitest';
import '@testing-library/jest-dom';

expect.extend(toHaveNoViolations);

beforeEach(() => {
  cleanup();
});

afterEach(() => {
  cleanup();
});

const options = [
  { value: 'option1', label: 'Option 1' },
  { value: 'option2', label: 'Option 2' },
];

describe('SelectField accessibility', () => {
  test('should pass accessibility checks with label', async () => {
    const { container } = render(<SelectField id="select-1" label="Test Select" options={options} />);
    const select = container.querySelector('select') as HTMLSelectElement;
    const results = await axe(select);
    expect(results).toHaveNoViolations();
  });

  test('should pass accessibility checks with error message', async () => {
    const { container } = render(
      <SelectField id="select-2" label="Test Select" options={options} error="This is required" />
    );
    const select = container.querySelector('select') as HTMLSelectElement;
    const results = await axe(select);
    expect(results).toHaveNoViolations();
  });

  test('should announce error state to screen readers', () => {
    render(<SelectField id="select-3" label="Test Select" options={options} error="This is required" />);
    const errorMessage = screen.getByText('This is required');
    expect(errorMessage).toBeInTheDocument();
    expect(errorMessage).toHaveAttribute('role', 'alert');
  });

  test('should have proper label association', () => {
    const { container } = render(<SelectField id="select-4" label="Test Select" options={options} />);
    const select = container.querySelector('select') as HTMLSelectElement;
    expect(select).toHaveAttribute('id');
    expect(screen.getByLabelText('Test Select')).toBe(select);
  });

  test('should show disabled state properly', async () => {
    const { container } = render(<SelectField id="select-5" label="Test Select" options={options} disabled />);
    const select = container.querySelector('select') as HTMLSelectElement;
    expect(select).toBeDisabled();
    const results = await axe(select);
    expect(results).toHaveNoViolations();
  });

  test('should show required state properly', async () => {
    const { container } = render(<SelectField id="select-6" label="Test Select" options={options} required />);
    const select = container.querySelector('select') as HTMLSelectElement;
    expect(select).toBeRequired();
    const results = await axe(select);
    expect(results).toHaveNoViolations();
  });
});