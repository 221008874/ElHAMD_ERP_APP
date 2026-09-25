import { render, screen, waitFor } from '@testing-library/react';
import { axe } from 'jest-axe';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { buildDocumentVerification, getCompanyIdentity, logExport } from '../../lib/documentVerification';
import { DocPrintDialog, type DocPrintProps } from './DocPrintDialog';
import '@testing-library/jest-dom';

const mocks = vi.hoisted(() => ({
  buildDocumentVerification: vi.fn(),
  getCompanyIdentity: vi.fn(),
  logExport: vi.fn(),
  user: {
    id: 'user-1',
    displayName: 'مستخدم التحقق',
    email: 'verify@example.com',
    roleId: 'admin',
  },
}));

vi.mock('../../lib/documentVerification', () => ({
  buildDocumentVerification: mocks.buildDocumentVerification,
  getCompanyIdentity: mocks.getCompanyIdentity,
  logExport: mocks.logExport,
}));

vi.mock('../../stores/authStore', () => ({
  useAuthStore: (selector: (state: { user: unknown }) => unknown) =>
    selector({
      user: {
        id: 'user-1',
        displayName: 'مستخدم التحقق',
        email: 'verify@example.com',
        roleId: 'admin',
      },
    }),
}));

vi.mock('../layout/CompanyIdentityHeader', () => ({
  CompanyIdentityHeader: () => <div>هوية الشركة</div>,
}));

vi.mock('qrcode.react', () => ({
  QRCodeSVG: ({ value, title }: { value: string; title: string }) => (
    <svg role="img" aria-label={title} data-value={value}>
      <title>{title}</title>
    </svg>
  ),
}));

const company = {
  name: 'مصنع الاختبار',
  taxId: '3001234567',
  address: 'العنوان',
  phone: '0100000000',
  email: 'company@example.com',
};

const verification = {
  company,
  user: {
    id: mocks.user.id,
    displayName: mocks.user.displayName,
    email: mocks.user.email,
    role: mocks.user.roleId,
  },
  generatedAt: '2026-09-25T10:00:00.000Z',
  generatedAtLabel: '2026-09-25 13:00',
  exportId: 'EXP-20260925-ABC234',
  sha256: 'a'.repeat(64),
  rowCount: 1,
};

const documentData: Omit<DocPrintProps, 'open' | 'onClose'> = {
  title: 'فاتورة بيع',
  docNumber: 'SAL-2026-001',
  reportCode: 'sales-invoice-print',
  fields: [{ label: 'العميل', value: 'عميل الاختبار' }],
  lines: [{ code: 'P-1', name: 'صنف', quantity: '2', unit: 'قطعة', unitPrice: '50', total: '100' }],
  totals: [{ label: 'الإجمالي', value: '100', strong: true }],
  notes: 'ملاحظة اختبارية',
  footerLabel: 'التوقيع / الختم',
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getCompanyIdentity.mockResolvedValue(company);
  mocks.buildDocumentVerification.mockResolvedValue(verification);
});

describe('DocPrintDialog verification QR', () => {
  test('hashes the full printable payload and exposes the QR accessibly', async () => {
    render(
      <DocPrintDialog
        open
        onClose={vi.fn()}
        title={documentData.title}
        docNumber={documentData.docNumber}
        reportCode={documentData.reportCode}
        fields={documentData.fields}
        lines={documentData.lines}
        totals={documentData.totals}
        notes={documentData.notes}
      />,
    );

    await waitFor(() => expect(mocks.buildDocumentVerification).toHaveBeenCalledOnce());
    const input = mocks.buildDocumentVerification.mock.calls[0]?.[0] as {
      company: typeof company;
      payloadLines: string[];
    };
    const payload = JSON.parse(input.payloadLines[0] ?? '{}');

    expect(input.company).toEqual(company);
    expect(payload).toEqual({
      version: 1,
      document: {
        title: documentData.title,
        docNumber: documentData.docNumber,
        reportCode: documentData.reportCode,
      },
      identity: {
        company,
        user: {
          id: mocks.user.id,
          displayName: mocks.user.displayName,
          email: mocks.user.email,
          role: mocks.user.roleId,
        },
      },
      fields: documentData.fields,
      lines: documentData.lines,
      totals: documentData.totals,
      notes: documentData.notes,
      footerLabel: documentData.footerLabel,
    });
    const qr = screen.getByRole('img', { name: 'رمز التحقق من المستند' });
    expect(JSON.parse(qr.getAttribute('data-value') ?? '{}')).toEqual({
      type: 'factory-erp-document-verification',
      version: 1,
      exportId: verification.exportId,
      sha256: verification.sha256,
    });
    expect(screen.getByText('امسح الرمز للتحقق')).toBeInTheDocument();
    expect(await axe(document.body)).toHaveNoViolations();
  });
});
