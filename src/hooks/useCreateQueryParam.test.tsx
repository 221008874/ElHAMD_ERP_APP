import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { useCreateQueryParam } from './useCreateQueryParam';
import { describe, test, beforeEach, afterEach } from 'vitest';
import '@testing-library/jest-dom';

function Harness() {
  const [open, setOpen] = useCreateQueryParam();
  const { search } = useLocation();
  return (
    <div>
      <p data-testid="state">{open ? 'open' : 'closed'}</p>
      <p data-testid="search">{search}</p>
      <button onClick={() => setOpen(true)}>open</button>
      <button onClick={() => setOpen(false)}>close</button>
    </div>
  );
}

function renderHarness(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Harness />
    </MemoryRouter>,
  );
}

beforeEach(() => {
  cleanup();
});

afterEach(() => {
  cleanup();
});

describe('useCreateQueryParam', () => {
  test('starts open with ?create=1', () => {
    renderHarness('/production/orders?create=1');
    expect(screen.getByTestId('state')).toHaveTextContent('open');
  });

  test('starts closed without the param', () => {
    renderHarness('/production/orders');
    expect(screen.getByTestId('state')).toHaveTextContent('closed');
  });

  test('manual open works without the param', () => {
    renderHarness('/production/orders');
    fireEvent.click(screen.getByRole('button', { name: 'open' }));
    expect(screen.getByTestId('state')).toHaveTextContent('open');
  });

  test('closing consumes the param without touching the path', () => {
    renderHarness('/production/orders?create=1');
    fireEvent.click(screen.getByRole('button', { name: 'close' }));
    expect(screen.getByTestId('state')).toHaveTextContent('closed');
    expect(screen.getByTestId('search')).toHaveTextContent('');
  });

  test('ignores other param values', () => {
    renderHarness('/production/orders?create=0');
    expect(screen.getByTestId('state')).toHaveTextContent('closed');
  });
});
