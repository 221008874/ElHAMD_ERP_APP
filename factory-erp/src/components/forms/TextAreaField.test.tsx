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

  test('uses a leading-snug label and stays above the 40px touch target', () => {
    const { container } = render(<TextAreaField id="textarea-7" label="الملاحظات" />);
    const textarea = container.querySelector('textarea') as HTMLTextAreaElement;
    // `leading-none` (line-height 1) clips Arabic descenders (ر، و، ي) and
    // stacked diacritics.
    const label = screen.getByText('الملاحظات');
    expect(label.className).toContain('leading-snug');
    expect(textarea.className).toContain('leading-snug');
    // B15 exists to raise UNDER-sized controls to the 40px touch target. This
    // one is `min-h-[80px]` and is deliberately NOT lowered to `h-10`, which
    // would collapse a notes field to two lines and make long free text
    // unreadable. Asserted as a floor so a later edit cannot shrink it below
    // the shared target.
    expect(textarea.className).toContain('min-h-[80px]');
    expect(textarea.className).not.toMatch(/(^|\s)h-9(\s|$)/);
  });
});

/**
 * The id used to be derived from the LABEL TEXT
 * (`label?.toLowerCase().replace(/\s+/g,'-')`). Two fields sharing an Arabic
 * label — two "السبب" notes in a repeatable row — produced DUPLICATE DOM ids
 * and both `<label htmlFor>` pointed at the same control.
 */
describe('TextAreaField identity', () => {
  test('two fields rendered with the SAME label get different DOM ids', () => {
    render(
      <div>
        <TextAreaField label="السبب" />
        <TextAreaField label="السبب" />
      </div>,
    );
    const areas = screen.getAllByLabelText('السبب');
    expect(areas).toHaveLength(2);
    expect(areas[0]!.id).toBeTruthy();
    expect(areas[0]!.id).not.toBe(areas[1]!.id);
  });

  test('an explicit id still wins', () => {
    render(<TextAreaField id="explicit" label="السبب" />);
    expect(screen.getByLabelText('السبب')).toHaveAttribute('id', 'explicit');
  });
});