/* eslint-disable react-refresh/only-export-components -- harness entry point, not an app module */
/**
 * Responsive-verification fixture. NOT part of the app.
 *
 * Mounts the REAL shared primitives (`DataTable`, `ActionsMenu`,
 * `PaginationControls`, `FormDialog`, `ConfirmDialog`, `DetailsDrawer`,
 * `PageHeader`) inside a real TanStack table and a real `AppLayout` shell, so
 * `audit/responsive-verify.mjs` measures the shipped code rather than a
 * hand-written copy of its classes. A regression in any shared primitive shows
 * up here as a real geometry failure.
 *
 * Rendered by the dev server at `/audit/responsive-fixture.html`.
 */
import { StrictMode, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import {
  useReactTable,
  getCoreRowModel,
  getSortedRowModel,
  type ColumnDef,
} from '@tanstack/react-table';
import '../../src/index.css';

import { DataTable } from '../../src/components/data-table/DataTable';
import { ActionsMenu } from '../../src/components/data-table/ActionsMenu';
import { PaginationControls } from '../../src/components/data-table/PaginationControls';
import { TableToolbar } from '../../src/components/data-table/TableToolbar';
import { FormDialog } from '../../src/components/feedback/FormDialog';
import { ConfirmDialog } from '../../src/components/feedback/ConfirmDialog';
import { DetailsDrawer } from '../../src/components/master-data/DetailsDrawer';
import { PageHeader } from '../../src/components/layout/PageHeader';
import { StatusBadge } from '../../src/components/data-display/StatusBadge';
import { SelectField } from '../../src/components/forms/SelectField';
import { TextField } from '../../src/components/forms/TextField';

/** A deliberately WIDE row: the shape that produced the reported bug. */
interface Row {
  id: string;
  number: string;
  status: 'draft' | 'approved' | 'completed';
  from: string;
  to: string;
  items: string;
  date: string;
  user: string;
}

/**
 * A ~450-character Arabic description — the exact shape that used to push the
 * dialog header past its `85dvh` cap and make the footer unreachable.
 */
const LONG_AR = 'هل توافق على تحويل المخزون هذا؟ لن تتحرك الكميات الآن، بل ستُرحّل عند الإكمال. '.repeat(9);

const DATA: Row[] = [
  {
    id: '1',
    number: 'TRF-000001',
    status: 'draft',
    from: 'المستودع الرئيسي — القاهرة',
    to: 'مستودع الفرع — الإسكندرية',
    items: 'صنف تجريبي واحد',
    date: '12‏/3‏/2026',
    user: 'user.name@example.com',
  },
  {
    id: '2',
    number: 'TRF-000002',
    status: 'approved',
    from: 'المستودع الرئيسي — القاهرة',
    to: 'مستودع الفرع — الإسكندرية',
    items: 'صنف تجريبي اثنان',
    date: '13‏/3‏/2026',
    user: 'user.name@example.com',
  },
];

const columns: ColumnDef<Row>[] = [
  { accessorKey: 'number', header: 'رقم التحويل', cell: (i) => <bdi dir="ltr">{i.getValue<string>()}</bdi> },
  { accessorKey: 'status', header: 'الحالة', cell: (i) => <StatusBadge status={i.getValue<string>()} /> },
  { accessorKey: 'from', header: 'من' },
  { accessorKey: 'to', header: 'إلى' },
  { accessorKey: 'items', header: 'العناصر', cell: (_i) => 'صنف تجريبي واحد' },
  { accessorKey: 'date', header: 'التاريخ', cell: (i) => <bdi dir="ltr" className="tabular-nums whitespace-nowrap">{i.getValue<string>()}</bdi> },
  { accessorKey: 'user', header: 'أنشئ بواسطة', cell: (i) => <span dir="ltr" className="block max-w-[10rem] truncate" title={i.getValue<string>()}>{i.getValue<string>()}</span> },
  {
    id: 'actions',
    header: '',
    cell: () => (
      <ActionsMenu
        items={[
          { label: 'عرض', onClick: () => {} },
          { label: 'مستند', onClick: () => {} },
          { label: 'موافقة', onClick: () => {} },
          { label: 'إكمال', onClick: () => {} },
          { label: 'إلغاء', onClick: () => {}, variant: 'destructive' },
        ]}
      />
    ),
  },
];

function Fixture() {
  const [search, setSearch] = useState('');
  const [formOpen, setFormOpen] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);

  const table = useReactTable({
    data: DATA,
    columns,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
  });

  return (
    // Mirrors the real AppLayout shell + `#main-content` scroller.
    <div className="flex h-[100dvh] bg-background text-foreground" dir="rtl">
      <main className="relative flex flex-1 flex-col overflow-hidden" id="shell">
        <div id="main-content" className="flex-1 overflow-auto p-4 sm:p-6">
          <PageHeader
            title="تحويلات المخزون"
            description="تحويل المخزون بين المستودعات"
            actions={
              <>
                <button onClick={() => setFormOpen(true)} className="inline-flex h-9 items-center justify-center whitespace-nowrap rounded-md bg-primary px-4 text-sm text-primary-foreground">ورقة التكلفة</button>
                <button onClick={() => setConfirmOpen(true)} className="inline-flex h-9 items-center justify-center whitespace-nowrap rounded-md bg-primary px-4 text-sm text-primary-foreground">المراجعات</button>
                <button onClick={() => setDrawerOpen(true)} className="inline-flex h-9 items-center justify-center whitespace-nowrap rounded-md bg-primary px-4 text-sm text-primary-foreground">تفعيل</button>
              </>
            }
          />
          <TableToolbar searchValue={search} onSearchChange={setSearch} searchPlaceholder="بحث في التحويلات..." />
          <DataTable table={table} ariaLabel="جدول التحويلات" />
          <PaginationControls
            pageIndex={0}
            pageCount={12}
            totalItems={240}
            pageSize={20}
            onPageChange={() => {}}
            onPageSizeChange={() => {}}
          />
        </div>
      </main>

      <FormDialog open={formOpen} onOpenChange={setFormOpen} title="إنشاء تحويل مخزون — TRF-000003"
        description={LONG_AR}
        onSave={() => {}}>
        <SelectField label="المستودع المصدر" options={[{ value: 'a', label: 'المستودع الرئيسي' }, { value: 'b', label: 'مستودع الفرع' }]} placeholder="اختر" />
        <TextField label="الكمية" type="number" value={1} onChange={() => {}} />
      </FormDialog>

      <ConfirmDialog open={confirmOpen} onOpenChange={setConfirmOpen} title="تأكيد الإجراء"
        description={LONG_AR}
        onConfirm={() => {}} confirmLabel="موافقة" />

      <DetailsDrawer open={drawerOpen} onOpenChange={setDrawerOpen} title="تحويل TRF-000001"
        fields={[{ label: 'رقم التحويل', value: 'TRF-000001' }, { label: 'ملاحظات', value: 'ملاحظة طويلة '.repeat(80) }]} />
    </div>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <MemoryRouter>
      <Fixture />
    </MemoryRouter>
  </StrictMode>,
);
