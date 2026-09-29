import { render, screen, cleanup } from '@testing-library/react';
import { axe, toHaveNoViolations } from 'jest-axe';
import { CheckboxField } from './CheckboxField';
import { describe, test, beforeEach, afterEach } from 'vitest';
import '@testing-library/jest-dom';

expect.extend(toHaveNoViolations);

beforeEach(() => {
  cleanup();
});

afterEach(() => {
  cleanup();
});

describe('CheckboxField accessibility', () => {
  test('should pass accessibility checks with label', async () => {
    const { container } = render(<CheckboxField id="checkbox-1" label="Test Checkbox" />);
    const checkbox = container.querySelector('input[type="checkbox"]') as HTMLInputElement;
    const results = await axe(checkbox);
    expect(results).toHaveNoViolations();
  });

  test('should have proper label association', () => {
    const { container } = render(<CheckboxField id="checkbox-2" label="Test Checkbox" />);
    const checkbox = container.querySelector('input[type="checkbox"]') as HTMLInputElement;
    expect(checkbox).toHaveAttribute('id');
    expect(screen.getByLabelText('Test Checkbox')).toBe(checkbox);
  });

  test('should show disabled state properly', async () => {
    const { container } = render(<CheckboxField id="checkbox-3" label="Test Checkbox" disabled />);
    const checkbox = container.querySelector('input[type="checkbox"]') as HTMLInputElement;
    expect(checkbox).toBeDisabled();
    const results = await axe(checkbox);
    expect(results).toHaveNoViolations();
  });

  test('should show required state properly', async () => {
    const { container } = render(<CheckboxField id="checkbox-4" label="Test Checkbox" required />);
    const checkbox = container.querySelector('input[type="checkbox"]') as HTMLInputElement;
    expect(checkbox).toBeRequired();
    const results = await axe(checkbox);
    expect(results).toHaveNoViolations();
  });

  test('should show checked state properly', async () => {
    const { container } = render(<CheckboxField id="checkbox-5" label="Test Checkbox" defaultChecked />);
    const checkbox = container.querySelector('input[type="checkbox"]') as HTMLInputElement;
    expect(checkbox).toBeChecked();
    const results = await axe(checkbox);
    expect(results).toHaveNoViolations();
  });

  test('uses a leading-snug label for Arabic legibility', () => {
    render(<CheckboxField id="checkbox-6" label="تفعيل" />);
    // `leading-none` (line-height 1) clips Arabic descenders and diacritics.
    expect(screen.getByText('تفعيل').className).toContain('leading-snug');
  });
});

/**
 * The id used to be derived from the LABEL TEXT
 * (`label?.toLowerCase().replace(/\s+/g,'-')`). A "نشط" toggle repeated per
 * line item produced DUPLICATE DOM ids and both `<label htmlFor>` pointed at
 * the same control, so only the first toggle could be toggled by its label.
 */
describe('CheckboxField identity', () => {
  test('two fields rendered with the SAME label get different DOM ids', () => {
    render(
      <div>
        <CheckboxField label="نشط" />
        <CheckboxField label="نشط" />
      </div>,
    );
    const boxes = screen.getAllByLabelText('نشط');
    expect(boxes).toHaveLength(2);
    expect(boxes[0]!.id).toBeTruthy();
    expect(boxes[0]!.id).not.toBe(boxes[1]!.id);
  });

  test('an explicit id still wins', () => {
    render(<CheckboxField id="explicit" label="نشط" />);
    expect(screen.getByLabelText('نشط')).toHaveAttribute('id', 'explicit');
  });
});