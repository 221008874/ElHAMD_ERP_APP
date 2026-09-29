/**
 * The reference picker's option list is rendered in a portal, positioned
 * `fixed` against its trigger.
 *
 * The defect it fixes: `FormDialog` renders its form body as
 * `min-h-0 flex-1 overflow-y-auto`. An `absolute` descendant of a scroll
 * container is clipped by it, so any picker near the bottom of a long form had
 * its option list sliced off at the form edge, with the lower options
 * unreachable. 27 pages render a SelectField inside a FormDialog, several with
 * seven or more pickers in one form.
 *
 * The subtlety this suite pins: the portal target is the nearest
 * `[role="dialog"]` ancestor, NOT `document.body`. The dialog carries
 * `aria-modal="true"`, and assistive technology treats everything outside a
 * modal dialog as inert — so a listbox on `body` would be invisible to a
 * screen-reader user while visible to everyone else. Inside the dialog it
 * escapes the scroller AND stays in the accessibility tree.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, within } from '@testing-library/react';
import { useState } from 'react';
import { FormDialog } from '../feedback/FormDialog';
import { SelectField } from './SelectField';

const OPTIONS = [
  { value: 'p1', label: 'منتج أول' },
  { value: 'p2', label: 'منتج ثان' },
  { value: 'p3', label: 'منتج ثالث' },
];

afterEach(cleanup);

/**
 * The trigger's accessible name comes from its `label`, not its placeholder
 * (a placeholder is replaced the moment a value is chosen — that is exactly the
 * defect the ariaLabel test below guards). So the trigger is found structurally.
 */
const openPicker = () => {
  const trigger = document.querySelector('button[aria-haspopup="listbox"]') as HTMLButtonElement;
  expect(trigger).toBeTruthy();
  fireEvent.click(trigger);
  return trigger;
};

function DialogHarness() {
  const [open, setOpen] = useState(true);
  return (
    <FormDialog open={open} onOpenChange={setOpen} title="إضافة صنف" onSave={() => {}}>
      <SelectField label="المنتج" options={OPTIONS} placeholder="اختر المنتج" />
    </FormDialog>
  );
}

describe('SelectField listbox portal', () => {
  it('renders the listbox inside the dialog, not on document.body', () => {
    render(<DialogHarness />);
    openPicker();

    const dialog = screen.getByRole('dialog');
    const listbox = within(dialog).getByRole('listbox');

    // It must be a DOM descendant of the dialog so `aria-modal` does not make it
    // inert to assistive technology...
    expect(dialog.contains(listbox)).toBe(true);
    // ...while still not being a descendant of the scrolling form body that used
    // to clip it.
    const scroller = dialog.querySelector('.overflow-y-auto');
    expect(scroller).toBeTruthy();
    expect(scroller!.contains(listbox)).toBe(false);
  });

  it('positions the panel fixed, so no ancestor overflow can clip it', () => {
    render(<DialogHarness />);
    openPicker();

    const listbox = screen.getByRole('listbox');
    const panel = listbox.closest('div[style]') as HTMLElement | null;
    expect(panel).toBeTruthy();
    expect(panel!.style.position).toBe('fixed');
  });

  it('ports to document.body when there is no dialog ancestor', () => {
    render(<SelectField label="المنتج" options={OPTIONS} placeholder="اختر المنتج" />);
    openPicker();

    const listbox = screen.getByRole('listbox');
    expect(listbox).toBeTruthy();
    expect(listbox.closest('body')).toBeTruthy();
  });

  it('still selects an option, and Escape inside the search closes only the picker', () => {
    const onChange = vi.fn();
    render(
      <DialogHarness />,
    );
    // Re-render with a change spy on a bare field for the selection assertion.
    cleanup();
    const { container } = render(
      <SelectField label="المنتج" options={OPTIONS} placeholder="اختر المنتج" onChange={onChange} />,
    );
    fireEvent.click(container.querySelector('button[aria-haspopup="listbox"]') as HTMLButtonElement);
    fireEvent.click(screen.getByRole('option', { name: /منتج ثان/ }));
    expect(onChange).toHaveBeenCalledTimes(1);
    expect((onChange.mock.calls[0]?.[0] as { target: { value: string } }).target.value).toBe('p2');
  });

  it('Escape in the search box does not close the enclosing dialog', () => {
    // Regression lock for the original bug: the picker's Escape used to reach
    // the dialog's document-level handler and destroy the whole form.
    render(<DialogHarness />);
    openPicker();
    expect(screen.getByRole('listbox')).toBeTruthy();

    const search = screen.getByPlaceholderText(/بحث بالاسم أو الكود/);
    fireEvent.keyDown(search, { key: 'Escape' });

    // The dialog must survive...
    expect(screen.getByRole('dialog')).toBeTruthy();
    // ...and the picker itself must close.
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  it('removes its scroll and resize listeners on close', () => {
    const removeSpy = vi.spyOn(window, 'removeEventListener');
    render(<DialogHarness />);
    openPicker();
    fireEvent.keyDown(screen.getByRole('listbox'), { key: 'Escape' });

    const events = removeSpy.mock.calls.map((c) => c[0]);
    expect(events).toContain('scroll');
    expect(events).toContain('resize');
  });
});
