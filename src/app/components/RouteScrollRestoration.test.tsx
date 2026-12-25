import { render, screen, cleanup, fireEvent, act } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useNavigate } from 'react-router-dom';
import { describe, test, beforeEach, afterEach, expect, vi } from 'vitest';
import '@testing-library/jest-dom';
import { RouteScrollRestoration } from './RouteScrollRestoration';

const STORAGE_KEY = 'elhamd-erp-scroll-positions';

function Harness() {
  const navigate = useNavigate();
  return (
    <>
      <RouteScrollRestoration />
      <div id="main-content" data-testid="scroller">
        <button onClick={() => navigate('/second')}>الثانية</button>
        <button onClick={() => navigate(-1)}>رجوع</button>
        <div style={{ height: 2000 }}>محتوى طويل</div>
      </div>
    </>
  );
}

function renderApp() {
  return render(
    <MemoryRouter initialEntries={['/first']}>
      <Routes>
        <Route path="*" element={<Harness />} />
      </Routes>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  cleanup();
  window.sessionStorage.clear();
  vi.useFakeTimers();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('RouteScrollRestoration', () => {
  test('forward navigation starts at the top, back restores the offset', () => {
    renderApp();
    const scroller = screen.getByTestId('scroller');
    scroller.scrollTop = 300;

    fireEvent.click(screen.getByRole('button', { name: 'الثانية' }));
    expect(scroller.scrollTop).toBe(0);

    fireEvent.click(screen.getByRole('button', { name: 'رجوع' }));
    expect(scroller.scrollTop).toBe(300);
  });

  test('a scrolled offset is persisted per history entry (throttled)', () => {
    renderApp();
    const scroller = screen.getByTestId('scroller');
    scroller.scrollTop = 120;
    fireEvent.scroll(scroller);
    // Nothing is written on every scroll event...
    expect(window.sessionStorage.getItem(STORAGE_KEY)).toBeNull();
    // ...only after the throttle window.
    act(() => {
      vi.advanceTimersByTime(200);
    });
    const saved = JSON.parse(window.sessionStorage.getItem(STORAGE_KEY) ?? '{}') as Record<string, number>;
    expect(Object.values(saved)).toContain(120);
  });
});
