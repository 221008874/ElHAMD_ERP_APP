import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import '@testing-library/jest-dom';
import { DocumentPreview } from './DocumentPreview';

/** UTF-8 safe base64, matching what the download API returns. */
function toBase64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

afterEach(cleanup);

describe('DocumentPreview', () => {
  it('renders an image inline', () => {
    render(<DocumentPreview mimeType="image/png" content="AAAA" fileName="logo.png" onClose={() => {}} />);
    const img = screen.getByRole('img', { name: 'logo.png' });
    expect(img.getAttribute('src')).toBe('data:image/png;base64,AAAA');
  });

  it('renders a PDF in an iframe', () => {
    render(<DocumentPreview mimeType="application/pdf" content="AAAA" fileName="invoice.pdf" onClose={() => {}} />);
    // Query all iframes in the document and find the one with title='invoice.pdf'
    // (there may be other elements with the same title, e.g. filename span)
    const allIframes = document.querySelectorAll('iframe');
    const pdfIframe = Array.from(allIframes).find(iframe => iframe.getAttribute('title') === 'invoice.pdf');
    expect(pdfIframe).toBeInTheDocument();
    expect(pdfIframe).toHaveAttribute('title', 'invoice.pdf');
  });

  it('renders text-like files verbatim, decoding Arabic UTF-8', () => {
    const text = 'المنتج,الكمية\nحديد,12';
    render(<DocumentPreview mimeType="text/csv" content={toBase64(text)} fileName="stock.csv" onClose={() => {}} />);
    expect(document.querySelector('pre')!.textContent).toBe(text);
  });

  it('renders JSON as text too', () => {
    render(<DocumentPreview mimeType="application/json" content={toBase64('{"a":1}')} fileName="meta.json" onClose={() => {}} />);
    expect(document.querySelector('pre')!.textContent).toBe('{"a":1}');
  });

  it('explains an unsupported type instead of rendering nothing', () => {
    render(
      <DocumentPreview
        mimeType="application/vnd.openxmlformats-officedocument.wordprocessingml.document"
        content="AAAA"
        fileName="contract.docx"
        onClose={() => {}}
      />,
    );
    expect(screen.getByText('معاينة هذا النوع من الملفات غير متاحة')).toBeInTheDocument();
  });

  it('offers a download from the preview when the caller provides one', () => {
    const onDownload = vi.fn();
    render(<DocumentPreview mimeType="application/pdf" content="AAAA" fileName="a.pdf" onClose={() => {}} onDownload={onDownload} />);
    fireEvent.click(screen.getByRole('button', { name: 'تحميل' }));
    expect(onDownload).toHaveBeenCalledOnce();
  });

  it('offers the download inside the unsupported-type fallback', () => {
    const onDownload = vi.fn();
    render(<DocumentPreview mimeType="application/msword" content="AAAA" fileName="a.doc" onClose={() => {}} onDownload={onDownload} />);
    fireEvent.click(screen.getByRole('button', { name: 'تحميل الملف' }));
    expect(onDownload).toHaveBeenCalledOnce();
  });

  it('closes on Escape', () => {
    const onClose = vi.fn();
    render(<DocumentPreview mimeType="image/png" content="AAAA" fileName="a.png" onClose={onClose} />);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledOnce();
  });
});
