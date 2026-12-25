/**
 * Escape inside an open reference picker must close the PICKER, not the form
 * that encloses it.
 *
 * `FormDialog` dismisses itself on a `document`-level Escape so a user can
 * abandon a half-filled form. A picker renders its own search box inside that
 * same dialog, and it only called `preventDefault()` on Escape — never
 * `stopPropagation()`. The keystroke therefore reached the document listener and
 * destroyed the whole create form, silently discarding every field the user had
 * already filled. The option list is a child of the dialog, so the child wins.
 */
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import '@testing-library/jest-dom';
import { useState } from 'react';
import { FormDialog } from '../feedback/FormDialog';
import { SelectField } from './SelectField';

const OPTIONS = [
  { value: 'piece', label: 'قطعة' },
  { value: 'kg', label: 'كجم' },
];

function Harness({ onClose }: { onClose: () => void }) {
  const [open, setOpen] = useState(true);
  return (
    <FormDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) {
          setOpen(false);
          onClose();
        }
      }}
      title="إضافة صنف"
      onSave={() => {}}
    >
      <label htmlFor="saved-name">الاسم</label>
      <input id="saved-name" defaultValue="typed by the user" />
      <SelectField label="الوحدة" options={OPTIONS} placeholder="اختر الوحدة..." />
    </FormDialog>
  );
}

function renderHarness() {
  const onClose = vi.fn();
  const utils = render(<Harness onClose={onClose} />);
  return { onClose, ...utils };
}

function openPicker() {
  const dialog = screen.getByRole('dialog');
  const trigger = dialog.querySelector('button[aria-haspopup="listbox"]') as HTMLButtonElement;
  fireEvent.click(trigger);
  return within(dialog).getByRole('listbox');
}

describe('SelectField escape handling', () => {
  it('collapses the option list without discarding the enclosing form', async () => {
    const { onClose } = renderHarness();
    const dialog = screen.getByRole('dialog');
    openPicker();

    const search = within(dialog).getByPlaceholderText('بحث بالاسم أو الكود...');
    await waitFor(() => expect(search).toHaveFocus());

    fireEvent.keyDown(search, { key: 'Escape' });

    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(within(dialog).queryByRole('listbox')).not.toBeInTheDocument();
    expect(within(dialog).getByLabelText('الاسم')).toHaveValue('typed by the user');
  });

  it('still lets the dialog handle Escape when no picker is open', () => {
    const { onClose } = renderHarness();
    const dialog = screen.getByRole('dialog');

    fireEvent.keyDown(dialog, { key: 'Escape' });

    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('keeps the option list open while the search has no match, so the form is not lost', () => {
    const { onClose } = renderHarness();
    const dialog = screen.getByRole('dialog');
    openPicker();

    const search = within(dialog).getByPlaceholderText('بحث بالاسم أو الكود...');
    fireEvent.change(search, { target: { value: 'ZZZ' } });
    fireEvent.keyDown(search, { key: 'Escape' });

    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('still selects through the listbox, so the value reaches the form', () => {
    const onChange = vi.fn();
    const { container } = render(
      <SelectField label="الوحدة" options={OPTIONS} placeholder="اختر" onChange={onChange} />,
    );
    fireEvent.click(container.querySelector('button[aria-haspopup="listbox"]') as HTMLButtonElement);
    // `screen`, not `within(container)`: the open listbox is portalled out of the
    // component so it is not clipped by a scrolling ancestor (FormDialog's body is
    // `overflow-y-auto`, which sliced the option list in half). Outside a dialog
    // the portal target is `document.body`, so the options are no longer inside
    // the render container. The tests above still scope to the dialog element,
    // because inside a dialog the panel is portalled to the DIALOG rather than
    // to body — which is deliberate, since `aria-modal` makes anything outside
    // the dialog inert to assistive technology.
    fireEvent.click(screen.getByRole('option', { name: /كجم/ }));

    expect(onChange).toHaveBeenCalledTimes(1);
    expect((onChange.mock.calls[0]?.[0] as { target: { value: string } }).target.value).toBe('kg');
  });

  // A picker rendered without a visible label (compact form rows) used to lose
  // every trace of a name the moment a value was chosen, because the placeholder
  // it was identified by was replaced by the selection.
  it('keeps an accessible name once a value is chosen and no visible label exists', () => {
    const { container, rerender } = render(
      <SelectField label="" ariaLabel="المنتج" options={OPTIONS} placeholder="اختر المنتج" />,
    );
    const trigger = () => container.querySelector('button[aria-haspopup="listbox"]') as HTMLButtonElement;

    expect(trigger()).toHaveAttribute('aria-label', 'المنتج');
    fireEvent.click(trigger());
    fireEvent.click(screen.getByRole('option', { name: /كجم/ }));

    rerender(<SelectField label="" ariaLabel="المنتج" options={OPTIONS} placeholder="اختر المنتج" value="kg" />);
    expect(trigger()).toHaveAccessibleName('المنتج');
  });

  it('falls back to the placeholder when no label and no ariaLabel are supplied', () => {
    const { container } = render(<SelectField label="" options={OPTIONS} placeholder="اختر المنتج" />);
    expect(container.querySelector('button[aria-haspopup="listbox"]')).toHaveAttribute(
      'aria-label',
      'اختر المنتج',
    );
  });

  it('does not shadow the visible label with an aria-label', () => {
    const { container } = render(
      <SelectField label="الوحدة" ariaLabel="المنتج" options={OPTIONS} placeholder="اختر" />,
    );
    expect(container.querySelector('button[aria-haspopup="listbox"]')).not.toHaveAttribute('aria-label');
  });
});
