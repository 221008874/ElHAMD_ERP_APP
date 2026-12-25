/**
 * A native `<input type="date">` renders its day/month/year SEGMENTS in the
 * BROWSER's UI locale — `2026 / 11 / 02` in Latin digits on an Arabic-configured
 * Windows machine. Nothing in CSS, `lang` or `dir` can change that: the
 * segments belong to the OS control, not to our DOM.
 *
 * So the control stays (the native calendar, the numeric keyboard and the
 * accessibility semantics are worth far more than the digit shape) and the
 * SELECTED date is echoed underneath in Arabic, where `arDate` pins ar-EG and the
 * digits match every other figure in the app.
 */
import { describe, it, expect } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import '@testing-library/jest-dom';
import { TextField } from './TextField';

const ARABIC_DIGITS = /[٠-٩]/;
const LATIN_DIGITS = /[0-9]/;

describe('TextField with type="date"', () => {
  it('echoes the selected date in Arabic-Indic digits', () => {
    render(<TextField label="تاريخ الاستحقاق" type="date" value="2026-11-02" onChange={() => {}} />);

    // The native control keeps its yyyy-mm-dd value for the form…
    expect(screen.getByLabelText('تاريخ الاستحقاق')).toHaveValue('2026-11-02');
    // …and the readable echo is Arabic.
    const echo = screen.getByText(/[٠-٩]/);
    expect(echo.textContent).toMatch(ARABIC_DIGITS);
    // a date rendered as Latin digits is exactly what this exists to stop
    expect(echo.textContent).not.toMatch(LATIN_DIGITS);
  });

  it('shows no echo while the field is empty', () => {
    const { container } = render(
      <TextField label="تاريخ الاستحقاق" type="date" value="" onChange={() => {}} />,
    );
    expect(container.querySelectorAll('p')).toHaveLength(0);
  });

  it('ignores an unparseable value rather than printing a wrong date', () => {
    const { container } = render(
      <TextField label="تاريخ الاستحقاق" type="date" value="not-a-date" onChange={() => {}} />,
    );
    expect(container.querySelectorAll('p')).toHaveLength(0);
    cleanup();
  });

  it('leaves non-date text fields exactly as they were', () => {
    const { container } = render(
      <TextField label="ملاحظات" value="بضاعة" onChange={() => {}} />,
    );
    expect(container.querySelectorAll('p')).toHaveLength(0);
    expect(screen.getByLabelText('ملاحظات')).toHaveValue('بضاعة');
  });

  it('still shows a validation error', () => {
    render(
      <TextField
        label="تاريخ الاستحقاق"
        type="date"
        value="2026-11-02"
        error="هذا الحقل مطلوب"
        onChange={() => {}}
      />,
    );
    expect(screen.getByRole('alert')).toHaveTextContent('هذا الحقل مطلوب');
  });
});
