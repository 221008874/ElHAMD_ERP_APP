import { describe, it, expect, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import '@testing-library/jest-dom';
import { MemoryRouter } from 'react-router-dom';
import DocumentScanPage from '../pages/DocumentScanPage';

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';
const WINDOWS_DESKTOP = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';

const originalUserAgent = window.navigator.userAgent;

function setUserAgent(value: string) {
  Object.defineProperty(window.navigator, 'userAgent', { value, configurable: true });
}

function renderPage() {
  return render(
    <MemoryRouter>
      <DocumentScanPage />
    </MemoryRouter>,
  );
}

afterEach(() => {
  cleanup();
  setUserAgent(originalUserAgent);
});

describe('DocumentScanPage', () => {
  it('refuses to open on a desktop', () => {
    setUserAgent(WINDOWS_DESKTOP);
    renderPage();
    expect(screen.getByText('هذه الصفحة تعمل على الهاتف فقط')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /تشغيل الكاميرا/ })).toBeNull();
    expect(screen.getByRole('link', { name: 'التحقق من مستند يدويًا' })).toBeInTheDocument();
  });

  it('offers the camera on a phone and explains when the browser has no camera API', async () => {
    setUserAgent(IPHONE);
    renderPage();

    fireEvent.click(screen.getByRole('button', { name: 'تشغيل الكاميرا والمسح' }));

    // jsdom has no getUserMedia: the page must report that, not hang.
    expect(await screen.findByRole('alert')).toHaveTextContent('تعذّر تشغيل الكاميرا');
  });
});
