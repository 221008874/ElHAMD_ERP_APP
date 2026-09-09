import { render, screen, cleanup } from '@testing-library/react';
import { axe, toHaveNoViolations } from 'jest-axe';
import { TextAreaField } from './TextAreaField';
import { describe, test, beforeEach, afterEach } from 'vitest';
import '@testing-library/jest-dom';

expect.extend(toHaveNoViolations);

beforeEach(() => {
  cleanup();
});

afterEach(() => {
  cleanup();
});

describe('TextAreaField accessibility', () => {
  test('should pass accessibility checks with label', async () => {
    const { container } = render(<TextAreaField id="textarea-1" label="Test Textarea" />);
    const textarea = container.querySelector('textarea') as HTMLTextAreaElement;
    const results = await axe(textarea);
    expect(results).toHaveNoViolations();
  });

  test('should pass accessibility checks with error message', async () => {
    const { container } = render(
      <TextAreaField id="textarea-2" label="Test Textarea" error="This is required" />
    );
    const textarea = container.querySelector('textarea') as HTMLTextAreaElement;
    const results = await axe(textarea);
    expect(results).toHaveNoViolations();
  });

  test('should announce error state to screen readers', () => {
    render(<TextAreaField id="textarea-3" label="Test Textarea" error="This is required" />);
    const errorMessage = screen.getByText('This is required');
    expect(errorMessage).toBeInTheDocument();
    expect(errorMessage).toHaveAttribute('role', 'alert');
  });

  test('should have proper label association', () => {
    const { container } = render(<TextAreaField id="textarea-4" label="Test Textarea" />);
    const textarea = container.querySelector('textarea') as HTMLTextAreaElement;
    expect(textarea).toHaveAttribute('id');
    expect(screen.getByLabelText('Test Textarea')).toBe(textarea);
  });

  test('should show disabled state properly', async () => {
    const { container } = render(<TextAreaField id="textarea-5" label="Test Textarea" disabled />);
    const textarea = container.querySelector('textarea') as HTMLTextAreaElement;
    expect(textarea).toBeDisabled();
    const results = await axe(textarea);
    expect(results).toHaveNoViolations();
  });

  test('should show required state properly', async () => {
    const { container } = render(<TextAreaField id="textarea-6" label="Test Textarea" required />);
    const textarea = container.querySelector('textarea') as HTMLTextAreaElement;
    expect(textarea).toBeRequired();
    const results = await axe(textarea);
    expect(results).toHaveNoViolations();
  });
});