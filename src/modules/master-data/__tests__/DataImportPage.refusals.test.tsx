/**
 * DataImportPage refusal feedback.
 *
 * A refused file used to be announced only by a toast, which disappears while
 * the operator is still fixing the file; a preview with rejected rows showed a
 * red count but no reason summary. The page must state WHY, persistently.
 */
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import '@testing-library/jest-dom';
import type { ImportPreview } from '../../../services/ImportService';

const previewImport = vi.hoisted(() => vi.fn());
const runImport = vi.hoisted(() => vi.fn());
const authPermissions = vi.hoisted(() => ({ hasPermission: vi.fn(() => true) }));

vi.mock('../../../services/ImportService', () => ({
  importTargets: () => [
    {
      id: 'products',
      label: 'المنتجات',
      columns: [{ header: 'name', label: 'الاسم', required: true, example: 'صامولة' }],
    },
  ],
  previewImport,
  runImport,
  buildImportTemplate: () => 'name\nصامولة\n',
}));

vi.mock('../../../lib/importWorkbook', () => ({
  buildImportWorkbook: vi.fn(),
  readImportWorkbook: vi.fn(),
}));

vi.mock('../../../lib/document/exportDocument', () => ({ downloadBlob: vi.fn() }));

vi.mock('../../../stores/authStore', () => ({
  useAuthStore: (selector: (state: unknown) => unknown) => selector({ user: { id: 'u1', email: 'u@test.com' }, hasPermission: authPermissions.hasPermission }),
}));

vi.mock('../../../components/feedback/toast/Toast', () => ({ useToast: () => ({ toast: vi.fn() }) }));

import DataImportPage from '../pages/DataImportPage';

const emptyPreview = (over: Partial<ImportPreview> = {}): ImportPreview => ({
  target: 'products',
  headers: ['name'],
  missingColumns: [],
  unknownColumns: [],
  rows: [],
  validCount: 0,
  duplicateCount: 0,
  errorCount: 0,
  ...over,
});

function renderPage() {
  return render(
    <MemoryRouter>
      <DataImportPage />
    </MemoryRouter>,
  );
}

async function pasteAndPreview() {
  fireEvent.change(screen.getByLabelText('أو الصق محتوى CSV'), { target: { value: 'name\nصامولة' } });
  fireEvent.click(screen.getByRole('button', { name: /معاينة/ }));
}

beforeEach(() => {
  vi.clearAllMocks();
  authPermissions.hasPermission.mockReturnValue(true);
});

afterEach(() => {
  cleanup();
});

describe('DataImportPage refusal reasons', () => {
  it('groups rejected preview rows by reason and says nothing can be imported', async () => {
    previewImport.mockResolvedValue(emptyPreview({
      rows: [
        { line: 2, raw: { name: 'أ' }, status: 'error', message: 'name: الاسم مطلوب' },
        { line: 3, raw: { name: 'ب' }, status: 'error', message: 'name: الاسم مطلوب' },
        { line: 4, raw: { name: 'ج' }, status: 'duplicate', message: 'الكود موجود مسبقاً: PRD-1' },
      ],
      errorCount: 2,
      duplicateCount: 1,
    }));
    renderPage();
    await pasteAndPreview();

    expect(await screen.findByText(/صفوف لن تُستورد \(3\)/)).toBeInTheDocument();
    expect(screen.getByText(/خطأ: name: الاسم مطلوب/)).toBeInTheDocument();
    expect(screen.getByText(/مكرر: الكود موجود مسبقاً: PRD-1/)).toBeInTheDocument();
    expect(screen.getByText('لا يوجد صف قابل للاستيراد — صحّح الأسباب ثم أعد رفع الملف.')).toBeInTheDocument();
  });

  it('allows a reader to preview but not import records', async () => {
    authPermissions.hasPermission.mockImplementation((permission: string) => permission.endsWith(':read'));
    previewImport.mockResolvedValue(emptyPreview({ validCount: 1 }));
    renderPage();
    await pasteAndPreview();
    const button = await screen.findByRole('button', { name: 'استيراد (1)' });
    expect(button).toBeDisabled();
    fireEvent.click(button);
    expect(runImport).not.toHaveBeenCalled();
  });

  it('keeps inputs locked while preview is running', async () => {
    previewImport.mockReturnValue(new Promise(() => {}));
    renderPage();
    await pasteAndPreview();
    expect(screen.getByLabelText('أو الصق محتوى CSV')).toBeDisabled();
    expect(screen.getByLabelText('نوع البيانات')).toBeDisabled();
  });

  it('explains a file refused for missing required columns', async () => {
    previewImport.mockResolvedValue(emptyPreview({ missingColumns: ['category', 'unitPrice'] }));
    renderPage();
    await pasteAndPreview();

    expect(await screen.findByText('لم يُقرأ أي صف: أعمدة مطلوبة ناقصة')).toBeInTheDocument();
    expect(screen.getByText(/category, unitPrice/)).toBeInTheDocument();
  });

  it('refuses an unsupported file type with a persistent reason', async () => {
    const { container } = renderPage();
    const input = container.querySelector('#import-file') as HTMLInputElement;
    const file = new File(['x'], 'invoice.pdf', { type: 'application/pdf' });

    fireEvent.change(input, { target: { files: [file] } });

    expect(await screen.findByText('لم يُقبل الملف أو المحتوى')).toBeInTheDocument();
    expect(screen.getByText(/صيغة الملف غير مدعومة/)).toBeInTheDocument();
  });
});
