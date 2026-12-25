import { render, screen, waitFor } from '@testing-library/react';
import { axe } from 'jest-axe';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { buildDocumentVerification, getCompanyIdentity, recordExportAudit } from '../../lib/documentVerification';
import { DocPrintDialog, type DocPrintProps } from './DocPrintDialog';
import '@testing-library/jest-dom';

const mocks = vi.hoisted(() => ({
  buildDocumentVerification: vi.fn(),
  getCompanyIdentity: vi.fn(),
  recordExportAudit: vi.fn(),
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
  recordExportAudit: mocks.recordExportAudit,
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
  mocks.recordExportAudit.mockResolvedValue(undefined);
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
    // The QR is a verification LINK, not a data blob: scanning it opens the
    // public verify page with the export id and hash pre-filled.
    const qrUrl = new URL(qr.getAttribute('data-value') ?? '', 'https://placeholder.invalid');
    expect(qrUrl.pathname).toBe('/verify');
    expect(qrUrl.searchParams.get('export')).toBe(verification.exportId);
    expect(qrUrl.searchParams.get('hash')).toBe(verification.sha256);
    expect(screen.getByText('امسح الرمز للتحقق')).toBeInTheDocument();
    expect(await axe(document.body)).toHaveNoViolations();
  });

  test('records the print audit before it claims the document is verifiable', async () => {
    render(
      <DocPrintDialog
        open
        onClose={vi.fn()}
        title={documentData.title}
        docNumber={documentData.docNumber}
        reportCode={documentData.reportCode}
        lines={documentData.lines}
      />,
    );

    const qr = await screen.findByRole('img', { name: 'رمز التحقق من المستند' });

    expect(qr).toBeInTheDocument();
    expect(mocks.recordExportAudit).toHaveBeenCalledWith(verification, {
      reportName: documentData.title,
      reportCode: documentData.reportCode,
      exportFormat: 'print',
      rowCount: 1,
      requireReportExportPermission: false,
    });
  });

  test('suppresses the verification footer and shows the failure when the audit cannot be recorded', async () => {
    mocks.recordExportAudit.mockRejectedValue(new Error('Export audit refused (403)'));
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    render(
      <DocPrintDialog
        open
        onClose={vi.fn()}
        title={documentData.title}
        docNumber={documentData.docNumber}
        reportCode={documentData.reportCode}
        lines={documentData.lines}
      />,
    );

    const alert = await screen.findByRole('alert');

    expect(alert).toHaveTextContent('لم يتم توثيق هذه الطباعة في سجل التدقيق');
    // The audit refusal is reported, in Arabic. This previously asserted the raw
    // English 'Export audit refused (403)' reaching an Arabic-only screen.
    expect(alert).toHaveTextContent(/صلاحية/);
    expect(alert).not.toHaveTextContent(/Export audit refused/i);
    expect(screen.queryByRole('img', { name: 'رمز التحقق من المستند' })).not.toBeInTheDocument();
    expect(screen.queryByText(/hash سجل التدقيق/)).not.toBeInTheDocument();
    expect(screen.queryByText(verification.exportId)).not.toBeInTheDocument();

    errorSpy.mockRestore();
  });

  test('gates a report print on the server-side reports:export check', async () => {
    render(
      <DocPrintDialog
        open
        onClose={vi.fn()}
        title={documentData.title}
        docNumber={documentData.docNumber}
        reportCode={documentData.reportCode}
        lines={documentData.lines}
        requireReportExportPermission
      />,
    );

    await screen.findByRole('img', { name: 'رمز التحقق من المستند' });

    expect(mocks.recordExportAudit).toHaveBeenCalledWith(
      verification,
      expect.objectContaining({ requireReportExportPermission: true }),
    );
  });

  /*
    REGRESSION (production incident): the audit call sent
    `reportCode: reportCode ?? title`, so a print whose caller passed no code
    posted the ARABIC title ("أمر بيع"). api/_lib/exportAudit.ts validates the
    code as a machine identifier -- `/^[A-Za-z0-9_.:-]{1,100}$/` -- refused it
    with HTTP 400, and the dialog then showed the red "print not audited"
    banner with no export id, no SHA-256 and no QR code on every sales order,
    delivery note and tax invoice print.
  */
  test('never invents a machine code out of the Arabic title', async () => {
    const arabicTitle = 'أمر بيع';

    render(
      <DocPrintDialog
        open
        onClose={vi.fn()}
        title={arabicTitle}
        docNumber="رقم الأمر: SO-000003"
        lines={documentData.lines}
      />,
    );

    await screen.findByRole('img', { name: 'رمز التحقق من المستند' });

    const auditInput = mocks.recordExportAudit.mock.calls[0]?.[1] as {
      reportName: string;
      reportCode?: string;
    };
    expect(auditInput.reportName).toBe(arabicTitle);
    // Absent, not the title: `postExportAudit` serialises undefined as null,
    // which the endpoint accepts (the row then keys off the report name).
    expect(auditInput.reportCode).toBeUndefined();

    // The hashed payload must state the same code the audit row carries.
    const buildInput = mocks.buildDocumentVerification.mock.calls[0]?.[0] as {
      reportCode?: string;
      payloadLines: string[];
    };
    expect(buildInput.reportCode).toBeUndefined();
    expect(JSON.parse(buildInput.payloadLines[0] ?? '{}')).toMatchObject({
      document: { title: arabicTitle, reportCode: null },
    });
  });
});
