import { render, screen, cleanup, fireEvent, within } from '@testing-library/react';
import { axe, toHaveNoViolations } from 'jest-axe';
import { SelectField } from './SelectField';
import { describe, test, beforeEach, afterEach, expect } from 'vitest';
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
