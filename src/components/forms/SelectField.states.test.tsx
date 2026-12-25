/**
 * The three states a reference picker must keep apart.
 *
 * The defect: the listbox decided its empty row from `options.length` alone, so
 * a dropdown opened while its query was still in flight — or after that query
 * FAILED — reported "لا توجد عناصر لعرضها" ("no items to display"). That is the
 * worst possible answer twice over: it tells the clerk a populated collection is
 * empty, and it makes a missing index or a denied permission indistinguishable
 * from "nothing to show". Three pickers in the supplier-invoice dialog
 * (`المورد`, `أمر الشراء`, `استلام البضائع المرتبطة`) all reported empty the
 * moment the dialog opened.
 */
import { describe, it, expect, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import '@testing-library/jest-dom';
import { SelectField } from './SelectField';

afterEach(cleanup);

/** The trigger's accessible name is its placeholder, so query the role+attr. */
function openTrigger(container: HTMLElement) {
  fireEvent.click(container.querySelector('button[aria-haspopup="listbox"]') as HTMLButtonElement);
}

describe('SelectField distinguishes loading, failure and emptiness', () => {
  it('says it is loading rather than claiming the collection is empty', () => {
    const { container } = render(
      <SelectField label="المورد" options={[]} loading placeholder="اختر المورد" />,
    );
    openTrigger(container);

    expect(screen.getByText('جاري تحميل العناصر…')).toBeInTheDocument();
    expect(screen.queryByText('لا توجد عناصر لعرضها')).not.toBeInTheDocument();
    // and announces itself as busy to assistive tech
    expect(screen.getByRole('listbox')).toHaveAttribute('aria-busy', 'true');
  });

  it('shows the reason a load failed, instead of an empty list', () => {
    const { container } = render(
      <SelectField
        label="المورد"
        options={[]}
        loadError="لا تملك صلاحية تنفيذ هذه العملية. راجع مدير النظام."
        placeholder="اختر المورد"
      />,
    );
    openTrigger(container);

    expect(screen.getByText(/تعذّر تحميل العناصر/)).toBeInTheDocument();
    expect(screen.getByText(/راجع مدير النظام/)).toBeInTheDocument();
    expect(screen.queryByText('لا توجد عناصر لعرضها')).not.toBeInTheDocument();
  });

  it('lets a call site explain WHY a list is legitimately empty', () => {
    const { container } = render(
      <SelectField
        label="أمر الشراء"
        options={[]}
        emptyMessage="لا يوجد أمر شراء مُرسل. أرسل أمراً من صفحة أوامر الشراء لتتمكن من المطابقة معه."
        placeholder="اختر أمر الشراء"
      />,
    );
    openTrigger(container);

    expect(screen.getByText(/لا يوجد أمر شراء مُرسل/)).toBeInTheDocument();
    expect(screen.queryByText('لا توجد عناصر لعرضها')).not.toBeInTheDocument();
  });

  it('falls back to the generic message, and still prefers the search wording', () => {
    // no loading, no error, no override -> the original generic copy
    const first = render(
      <SelectField label="المورد" options={[]} placeholder="اختر المورد" />,
    );
    openTrigger(first.container);
    expect(screen.getByText('لا توجد عناصر لعرضها')).toBeInTheDocument();
    cleanup();

    // a search over a LOADED list that matches nothing is a different statement,
    // and it wins over any caller-supplied emptyMessage
    const second = render(
      <SelectField
        label="المورد"
        options={[{ value: 's1', label: 'المورد الأول' }]}
        emptyMessage="لا يوجد موردون مسجلون"
        placeholder="اختر المورد"
      />,
    );
    openTrigger(second.container);
    fireEvent.change(screen.getByPlaceholderText(/بحث بالاسم/), {
      target: { value: 'zzz' },
    });
    expect(screen.getByText('لا توجد نتائج مطابقة')).toBeInTheDocument();
    expect(screen.queryByText('لا يوجد موردون مسجلون')).not.toBeInTheDocument();
  });
});
