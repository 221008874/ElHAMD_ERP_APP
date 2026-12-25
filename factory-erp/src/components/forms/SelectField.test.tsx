import { render, screen, cleanup, fireEvent, within } from '@testing-library/react';
import { axe, toHaveNoViolations } from 'jest-axe';
import { SelectField } from './SelectField';
import { describe, test, beforeEach, afterEach, expect, vi } from 'vitest';
import '@testing-library/jest-dom';

expect.extend(toHaveNoViolations);

beforeEach(() => {
  cleanup();
});

afterEach(() => {
  cleanup();
});

const options = [
  { value: 'option1', label: 'Option 1', secondary: 'First context', code: 'OPT-001', keywords: ['Option 1', 'OPT-001'] },
  { value: 'option2', label: 'Option 2', secondary: 'Second context', code: 'OPT-002', keywords: ['Option 2', 'OPT-002'] },
];

function openDropdown(container: HTMLElement) {
  const button = container.querySelector('button[aria-haspopup="listbox"]') as HTMLButtonElement;
  fireEvent.click(button);
  return button;
}

describe('SelectField accessibility', () => {
  test('should pass accessibility checks with label', async () => {
    const { container } = render(<SelectField id="select-1" label="Test Select" options={options} />);
    const results = await axe(container);
    expect(results).toHaveNoViolations();
  });

  test('should pass accessibility checks with error message', async () => {
    const { container } = render(
      <SelectField id="select-2" label="Test Select" options={options} error="This is required" />
    );
    const results = await axe(container);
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
    expect(screen.getByText('Test Select')).toBeInTheDocument();
    const button = container.querySelector('button[aria-haspopup="listbox"]') as HTMLButtonElement;
    expect(button).toHaveAttribute('id', 'select-4-button');
  });

  test('should show disabled state properly', async () => {
    const { container } = render(<SelectField id="select-5" label="Test Select" options={options} disabled />);
    const button = container.querySelector('button[aria-haspopup="listbox"]') as HTMLButtonElement;
    expect(button).toBeDisabled();
    const results = await axe(container);
    expect(results).toHaveNoViolations();
  });

  test('should show required state properly', async () => {
    const { container } = render(<SelectField id="select-6" label="Test Select" options={options} required />);
    const native = container.querySelector('select') as HTMLSelectElement;
    expect(native).toBeRequired();
    const results = await axe(container);
    expect(results).toHaveNoViolations();
  });
});

describe('SelectField rich dropdown', () => {
  test('collapsed button shows placeholder when nothing selected', () => {
    const { container } = render(<SelectField id="rich-1" label="Rich" options={options} placeholder="Choose..." />);
    const button = container.querySelector('button[aria-haspopup="listbox"]') as HTMLButtonElement;
    expect(button).toHaveTextContent('Choose...');
  });

  test('collapsed value stays human-readable with code', () => {
    const { container } = render(
      <SelectField id="rich-2" label="Rich" options={options} value="option1" onChange={() => {}} />
    );
    const button = container.querySelector('button[aria-haspopup="listbox"]') as HTMLButtonElement;
    expect(button).toHaveTextContent('Option 1 · OPT-001');
  });

  test('dropdown renders primary + secondary + code lines', () => {
    const { container } = render(<SelectField id="rich-3" label="Rich" options={options} placeholder="Choose..." />);
    openDropdown(container);
    const listbox = screen.getByRole('listbox');
    const items = within(listbox).getAllByRole('option');
    expect(items).toHaveLength(2);
    expect(items[0]).toHaveTextContent('Option 1');
    expect(items[0]).toHaveTextContent('First context');
    expect(items[0]).toHaveTextContent('OPT-001');
  });

  test('search filters by code as well as name', () => {
    const { container } = render(<SelectField id="rich-4" label="Rich" options={options} placeholder="Choose..." />);
    openDropdown(container);
    const search = screen.getByPlaceholderText('بحث بالاسم أو الكود...') as HTMLInputElement;
    fireEvent.change(search, { target: { value: 'OPT-002' } });
    const items = within(screen.getByRole('listbox')).getAllByRole('option');
    expect(items).toHaveLength(1);
    expect(items[0]).toHaveTextContent('Option 2');
    fireEvent.change(search, { target: { value: 'Option 1' } });
    expect(within(screen.getByRole('listbox')).getAllByRole('option')).toHaveLength(1);
  });

  test('selecting an option fires onChange with the id value', () => {
    const seen: string[] = [];
    const { container } = render(
      <SelectField id="rich-5" label="Rich" options={options} onChange={(e) => seen.push(e.target.value)} />
    );
    openDropdown(container);
    const items = within(screen.getByRole('listbox')).getAllByRole('option');
    fireEvent.click(items[1]!);
    expect(seen).toEqual(['option2']);
    // Hidden native select mirrors the value for form integration.
    const native = container.querySelector('select') as HTMLSelectElement;
    expect(native.value).toBe('option2');
  });

  test('no internal technical id is presented as the primary label', () => {
    const withIds = [
      { value: 'firestore-doc-id-1', label: 'Human Name', secondary: 'ctx', code: 'SUP-001' },
    ];
    const { container } = render(<SelectField id="rich-6" label="Rich" options={withIds} />);
    openDropdown(container);
    const item = within(screen.getByRole('listbox')).getByRole('option');
    expect(item.textContent).not.toContain('firestore-doc-id-1');
    expect(item).toHaveTextContent('Human Name');
    expect(item).toHaveTextContent('SUP-001');
  });
});

/**
 * The DOM id used to be derived from the LABEL TEXT
 * (`label?.toLowerCase().replace(/\s+/g,'-')`). Any form with two pickers
 * sharing an Arabic label — two "الكمية" inputs in a line-item grid, a
 * "المنتج" picker repeated per row — produced DUPLICATE ids, so both
 * `<label htmlFor>` elements pointed at whichever control was registered first
 * and the second picker was left unlabelled.
 */
describe('SelectField identity', () => {
  test('two fields rendered with the SAME label get different DOM ids', () => {
    const { container } = render(
      <div>
        <SelectField label="الكمية" options={options} />
        <SelectField label="الكمية" options={options} />
      </div>,
    );
    const triggers = container.querySelectorAll('button[aria-haspopup="listbox"]');
    expect(triggers).toHaveLength(2);
    expect(triggers[0]!.id).not.toBe(triggers[1]!.id);
    expect(triggers[0]!.id).toBeTruthy();
    expect(triggers[1]!.id).toBeTruthy();

    // Each label must point at its OWN trigger, not at a shared id.
    const labels = screen.getAllByText('الكمية');
    expect(labels).toHaveLength(2);
    expect(labels[0]!.getAttribute('for')).toBe(triggers[0]!.id);
    expect(labels[1]!.getAttribute('for')).toBe(triggers[1]!.id);
  });

  test('the id is stable across re-renders', () => {
    const { container, rerender } = render(<SelectField label="المنتج" options={options} />);
    const before = container.querySelector('button[aria-haspopup="listbox"]')!.id;
    rerender(<SelectField label="المنتج" options={[...options, { value: 'x', label: 'X' }]} />);
    expect(container.querySelector('button[aria-haspopup="listbox"]')!.id).toBe(before);
  });

  test('an explicit id still wins over the generated one', () => {
    const { container } = render(<SelectField id="my-picker" label="المنتج" options={options} />);
    expect(container.querySelector('button[aria-haspopup="listbox"]')).toHaveAttribute('id', 'my-picker-button');
  });
});

describe('SelectField readability and keyboard announcement', () => {
  test('the collapsed value carries a title, so a truncated name is recoverable', () => {
    const long = [
      { value: 'p1', label: 'صنف باسم طويل جداً لا يمكن اختصاره داخل العمود الصغير', code: 'P-0001' },
    ];
    const { container } = render(<SelectField label="المنتج" options={long} value="p1" onChange={() => {}} />);
    const trigger = container.querySelector('button[aria-haspopup="listbox"]')!;
    const value = trigger.querySelector('span')!;
    expect(value.className).toContain('truncate');
    expect(value).toHaveAttribute('title', 'صنف باسم طويل جداً لا يمكن اختصاره داخل العمود الصغير · P-0001');
  });

  test('the listbox is never narrower than a readable 320px, even under a narrow trigger', () => {
    const { container } = render(<SelectField label="المنتج" options={options} className="w-48" />);
    openDropdown(container);
    const panel = screen.getByRole('listbox').parentElement as HTMLElement;
    // jsdom reports a zero-width trigger, so this asserts the floor itself.
    expect(panel.style.width).toBe('320px');
  });

  test('long option labels wrap to two lines instead of being truncated', () => {
    const long = [{ value: 'p1', label: 'مواد التعبئة والتغليف - أعلى', code: '114014' }];
    const { container } = render(<SelectField label="الحساب" options={long} />);
    openDropdown(container);
    const option = within(screen.getByRole('listbox')).getByRole('option');
    const primary = option.firstElementChild!.firstElementChild as HTMLElement;
    expect(primary.className).toContain('line-clamp-2');
    expect(primary.className).not.toContain('truncate');
    expect(primary).toHaveAttribute('title', 'مواد التعبئة والتغليف - أعلى');
  });

  /**
   * The reported defect: in the warehouse picker the code badge was `shrink-0`
   * with no width bound, so a long code (`FIX4WFIX4 مخزن`) consumed the row and
   * the warehouse name was clamped to `FIX4 ...` while the identifier stayed
   * fully visible. The name is the primary meaning and must never lose to the
   * code.
   */
  test('a long code truncates instead of crowding out the option name', () => {
    const optionsWithLongCode = [
      { value: 'w1', label: 'FIX4 مخزن', code: 'FIX4WFIX4 مخزن', secondary: 'الاقصر' },
    ];
    const { container } = render(<SelectField label="المخزن" options={optionsWithLongCode} />);
    openDropdown(container);
    const option = within(screen.getByRole('listbox')).getByRole('option');

    // The identifier is bounded and ellipsised (and stays recoverable via title)…
    const code = option.querySelector('[title="FIX4WFIX4 مخزن"]') as HTMLElement;
    expect(code).toBeTruthy();
    expect(code.className).toContain('max-w-[40%]');
    expect(code.className).toContain('min-w-0');
    expect(code.className).toContain('truncate');

    // …while the name keeps the flexible, wrapping primary slot.
    const label = option.querySelector('[title="FIX4 مخزن"]') as HTMLElement;
    expect(label.className).toContain('flex-1');
    expect(label.className).toContain('min-w-0');
    expect(label.className).toContain('line-clamp-2');
  });

  test('the placeholder is the title when nothing is selected', () => {
    const { container } = render(<SelectField label="المنتج" options={options} placeholder="اختر المنتج" />);
    const value = container.querySelector('button[aria-haspopup="listbox"] span')!;
    expect(value).toHaveAttribute('title', 'اختر المنتج');
  });

  test('the trigger control is h-10 and the label uses leading-snug', () => {
    const { container } = render(<SelectField label="المنتج" options={options} />);
    const trigger = container.querySelector('button[aria-haspopup="listbox"]')!;
    const label = screen.getByText('المنتج');
    expect(trigger.className).toContain('h-10');
    // `leading-none` (line-height 1) clips Arabic descenders and diacritics.
    expect(label.className).toContain('leading-snug');
  });

  test('the listbox announces the highlighted option via aria-activedescendant', () => {
    // jsdom implements no `scrollIntoView`, which `moveActive` calls to keep
    // the highlighted option visible. Stub it so the real ArrowDown path runs
    // end-to-end instead of the assertion being skipped.
    const scrollIntoView = vi.fn();
    const original = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = scrollIntoView;
    try {
      const { container } = render(<SelectField label="المنتج" options={options} placeholder="اختر" />);
      openDropdown(container);

      const listbox = screen.getByRole('listbox');
      const items = within(listbox).getAllByRole('option');
      expect(items).toHaveLength(2);
      // The active descendant must be a REAL id in the list, or the attribute
      // is worse than absent (it points at nothing and some AT drop the list).
      const activeId = listbox.getAttribute('aria-activedescendant');
      expect(activeId).toBeTruthy();
      expect(document.getElementById(activeId as string)).toBeTruthy();

      fireEvent.keyDown(screen.getByPlaceholderText('بحث بالاسم أو الكود...'), { key: 'ArrowDown' });
      const nextActive = screen.getByRole('listbox').getAttribute('aria-activedescendant');
      expect(nextActive).toBeTruthy();
      expect(nextActive).not.toBe(activeId);
      expect(document.getElementById(nextActive as string)).toHaveTextContent('Option 2');
      expect(scrollIntoView).toHaveBeenCalled();
    } finally {
      Element.prototype.scrollIntoView = original;
    }
  });

  test('aria-activedescendant is absent until the list is open', () => {
    render(<SelectField label="المنتج" options={options} />);
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
  });
});

/**
 * `className` used to be merged into the TRIGGER button, so call sites passing
 * native-input classes (`px-3 py-1.5 …` — `AuditLogsPage`) OVERRODE the
 * trigger's fixed height and produced a ~34px control sitting beside a 40px one
 * in the same filter bar. `className` now goes to the container, and
 * `triggerClassName` is the explicit way to style the button.
 */
describe('SelectField className routing', () => {
  test('className lands on the container, not the trigger', () => {
    const { container } = render(
      <SelectField label="المنتج" options={options} className="w-64" />,
    );
    const outer = container.firstElementChild as HTMLElement;
    const trigger = container.querySelector('button[aria-haspopup="listbox"]')!;

    expect(outer.className).toContain('w-64');
    expect(trigger.className).not.toContain('w-64');
  });

  test('a native-input className can no longer override the trigger height', () => {
    const { container } = render(
      <SelectField label="المنتج" options={options} className="rounded-md border bg-background px-3 py-1.5 text-sm" />,
    );
    const trigger = container.querySelector('button[aria-haspopup="listbox"]')!;
    expect(trigger.className).toContain('h-10');
    expect(trigger.className).not.toContain('py-1.5');
  });

  test('triggerClassName styles the button explicitly', () => {
    const { container } = render(
      <SelectField label="المنتج" options={options} triggerClassName="border-destructive" />,
    );
    const trigger = container.querySelector('button[aria-haspopup="listbox"]')!;
    expect(trigger.className).toContain('border-destructive');
  });
});

/**
 * F5. A picker with neither a visible `label` nor an `ariaLabel` and no
 * `placeholder` was named ONLY by its own content — which is the collapsed
 * value, the very string the selection replaces. Compact filter rows
 * (`InspectionsPage`, `NcrsPage`, `CapasPage`, `WorkOrdersPage`) hit this
 * exactly, so the control's accessible name changed shape the moment a filter
 * was chosen, and was empty before that.
 */
describe('SelectField accessible name fallback', () => {
  test('a picker with no label, ariaLabel or placeholder still has a stable name', () => {
    const { container, rerender } = render(
      <SelectField options={options} value="" onChange={() => {}} />,
    );
    const trigger = () => container.querySelector('button[aria-haspopup="listbox"]')!;
    const emptyName = trigger().getAttribute('aria-label');
    expect(emptyName).toBeTruthy();

    rerender(<SelectField options={options} value="option1" onChange={() => {}} />);

    // The name does not change when a value is chosen.
    expect(trigger().getAttribute('aria-label')).toBe(emptyName);
  });

  test('an explicit ariaLabel takes precedence over the fallback', () => {
    const { container } = render(<SelectField ariaLabel="الحالة" options={options} />);
    expect(container.querySelector('button[aria-haspopup="listbox"]')).toHaveAttribute(
      'aria-label',
      'الحالة',
    );
  });
});
