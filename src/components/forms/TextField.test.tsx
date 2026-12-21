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

  test('uses a 40px control and a leading-snug label for Arabic legibility', () => {
    const { container } = render(<TextField id="test-field-7" label="الاسم" />);
    const input = container.querySelector('input') as HTMLInputElement;
    // `h-9` (36px) was below the 44px touch target used elsewhere in the app
    // and visibly smaller than the `h-10` footer buttons of the same dialog.
    expect(input.className).toContain('h-10');
    // `leading-none` (line-height 1) clips Arabic descenders (ر، و، ي) and
    // stacked diacritics.
    const label = screen.getByText('الاسم');
    expect(label.className).toContain('leading-snug');
  });
});

/**
 * The id used to be derived from the LABEL TEXT
 * (`label?.toLowerCase().replace(/\s+/g,'-')`). Two fields sharing an Arabic
 * label — two "الكمية" inputs in a line-item grid — produced DUPLICATE DOM ids
 * and both `<label htmlFor>` pointed at the same control.
 */
describe('TextField identity', () => {
  test('two fields rendered with the SAME label get different DOM ids', () => {
    render(
      <div>
        <TextField label="الكمية" />
        <TextField label="الكمية" />
      </div>,
    );
    const inputs = screen.getAllByLabelText('الكمية');
    expect(inputs).toHaveLength(2);
    expect(inputs[0]!.id).toBeTruthy();
    expect(inputs[0]!.id).not.toBe(inputs[1]!.id);
  });

  test('an explicit id still wins', () => {
    render(<TextField id="explicit" label="الكمية" />);
    expect(screen.getByLabelText('الكمية')).toHaveAttribute('id', 'explicit');
  });
});