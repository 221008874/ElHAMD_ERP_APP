import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { MemoryRouter } from 'react-router-dom';

/**
 * Public verification page: the network call is stubbed, the parsing and the
 * verdict rendering run for real.
 */

const verifyMock = vi.hoisted(() => vi.fn());

vi.mock('../services/documentVerifyApi', async () => {
  const actual = await vi.importActual<typeof import('../services/documentVerifyApi')>('../services/documentVerifyApi');
  return { ...actual, verifyDocument: verifyMock };
});

const VerifyDocumentPage = (await import('../pages/VerifyDocumentPage')).default;
const { VerifyRequestError } = await import('../services/documentVerifyApi');

const HASH = 'a'.repeat(64);
const FIELD = 'محتوى رمز QR أو بصمة SHA-256';

const verified = {
  verified: true as const,
  auditId: 'audit-1',
  exportId: 'EXP-20261223-QJT788',
  reportName: 'دفتر الأستاذ العام',
  generatedAt: '2026-12-23T20:55:28.528Z',
  companyName: 'مصنع الحمد',
  exportFormat: 'pdf',
  rowCount: 12,
};

function renderAt(path = '/verify') {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <VerifyDocumentPage />
    </MemoryRouter>,
  );
}

beforeEach(() => {
  verifyMock.mockReset();
});

afterEach(cleanup);

describe('VerifyDocumentPage', () => {
  it('disables the check until the pasted text contains a valid hash', () => {
    renderAt();
    const submit = screen.getByRole('button', { name: 'تحقق من المستند' });
    expect(submit).toBeDisabled();

    fireEvent.change(screen.getByLabelText(FIELD), { target: { value: 'abc' } });
    expect(screen.getByRole('alert')).toHaveTextContent('لم أتعرف على بصمة SHA-256 صالحة');
    expect(submit).toBeDisabled();
  });

  it('verifies a pasted legacy payload and shows the verdict', async () => {
    verifyMock.mockResolvedValue(verified);
    renderAt();

    fireEvent.change(screen.getByLabelText(FIELD), {
      target: { value: `ELHAMD-DOC&export_id=EXP-20261223-QJT788&sha256=${HASH}&generated_at=2026-12-23T20:55:28.528Z` },
    });
    expect(screen.getByText(/تم التعرف على/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'تحقق من المستند' }));

    expect(await screen.findByText('المستند موثّق')).toBeInTheDocument();
    expect(verifyMock).toHaveBeenCalledWith({ exportId: 'EXP-20261223-QJT788', sha256: HASH });
    expect(screen.getByText('دفتر الأستاذ العام')).toBeInTheDocument();
    expect(screen.getByText('مصنع الحمد')).toBeInTheDocument();
  });

  it('verifies automatically when opened from the printed QR link', async () => {
    verifyMock.mockResolvedValue(verified);
    renderAt(`/verify?export=EXP-20261223-QJT788&hash=${HASH}`);

    await waitFor(() => expect(verifyMock).toHaveBeenCalledWith({ exportId: 'EXP-20261223-QJT788', sha256: HASH }));
    expect(await screen.findByText('المستند موثّق')).toBeInTheDocument();
  });

  it('reports a document that is not in the audit trail', async () => {
    verifyMock.mockResolvedValue({ verified: false, reason: 'not_found' });
    renderAt(`/verify?hash=${HASH}`);
    expect(await screen.findByText(/لم يُعثر على المستند/)).toBeInTheDocument();
  });

  it('warns when the export id and the hash do not belong together', async () => {
    verifyMock.mockResolvedValue({ verified: false, reason: 'export_id_mismatch' });
    renderAt(`/verify?export=EXP-20261223-QJT788&hash=${HASH}`);
    expect(await screen.findByText('رقم التصدير لا يطابق البصمة')).toBeInTheDocument();
  });

  it('surfaces a transport failure instead of a verdict', async () => {
    verifyMock.mockRejectedValue(new VerifyRequestError('تعذّر الاتصال بالخادم. تحقق من الاتصال ثم أعد المحاولة.', 0));
    renderAt(`/verify?hash=${HASH}`);
    expect(await screen.findByRole('alert')).toHaveTextContent('تعذّر الاتصال بالخادم');
  });
});
