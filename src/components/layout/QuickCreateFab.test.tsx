import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import { axe, toHaveNoViolations } from 'jest-axe';
import { MemoryRouter } from 'react-router-dom';
import { QuickCreateFab } from './QuickCreateFab';
import { describe, test, beforeEach, afterEach, vi } from 'vitest';
import '@testing-library/jest-dom';

expect.extend(toHaveNoViolations);

// Grant every permission so the FAB renders.
vi.mock('../../stores/authStore', () => ({
  useAuthStore: () => ({ hasPermission: () => true }),
}));

beforeEach(() => {
  cleanup();
});

afterEach(() => {
  cleanup();
});

function renderFab() {
  // Mirror real usage: the FAB lives inside the <main> landmark in AppLayout,
  // so landmark-scoped axe rules see it as landmark-contained content.
  return render(
    <MemoryRouter initialEntries={['/']}>
      <main>
        <QuickCreateFab />
      </main>
    </MemoryRouter>,
  );
}

describe('QuickCreateFab accessibility', () => {
  test('passes axe checks when closed and when open', async () => {
    const { container } = renderFab();
    expect(await axe(container)).toHaveNoViolations();
    fireEvent.click(screen.getByRole('button', { expanded: false }));
    expect(await axe(document.body)).toHaveNoViolations();
  });

  test('trigger exposes expanded state', () => {
    renderFab();
    const trigger = screen.getByRole('button', { expanded: false });
    fireEvent.click(trigger);
    expect(trigger).toHaveAttribute('aria-expanded', 'true');
  });

  test('popup is a labelled group', () => {
    renderFab();
    fireEvent.click(screen.getByRole('button', { expanded: false }));
    expect(screen.getByRole('group')).toHaveAccessibleName();
  });

  test('escape closes the popup', () => {
    renderFab();
    const trigger = screen.getByRole('button', { expanded: false });
    fireEvent.click(trigger);
    expect(screen.getByRole('group')).toBeInTheDocument();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('group')).not.toBeInTheDocument();
  });
});

describe('QuickCreateFab menu sizing and focus (F4)', () => {
  test('menu width is clamped to the viewport, not a fixed 180px floor', () => {
    renderFab();
    fireEvent.click(screen.getByRole('button', { expanded: false }));
    const cls = screen.getByRole('group').className;
    expect(cls).toContain('max-w-[calc(100vw-2rem)]');
  });

  test('action labels never wrap mid-word', () => {
    renderFab();
    fireEvent.click(screen.getByRole('button', { expanded: false }));
    const group = screen.getByRole('group');
    const items = group.querySelectorAll('button');
    expect(items.length).toBeGreaterThan(1);
    items.forEach((item) => {
      expect(item).toHaveClass('whitespace-nowrap');
    });
  });

  test('opening the menu moves focus into it', () => {
    renderFab();
    const trigger = screen.getByRole('button', { expanded: false });
    fireEvent.click(trigger);
    const firstItem = screen.getByRole('group').querySelector('button')!;
    expect(firstItem).toHaveFocus();
  });

  test('escape returns focus to the trigger', () => {
    renderFab();
    const trigger = screen.getByRole('button', { expanded: false });
    fireEvent.click(trigger);
    expect(screen.getByRole('group').querySelector('button')).toHaveFocus();

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('group')).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });

  test('choosing an action closes the menu and returns focus to the trigger', () => {
    renderFab();
    const trigger = screen.getByRole('button', { expanded: false });
    fireEvent.click(trigger);
    const firstItem = screen.getByRole('group').querySelector('button')!;
    fireEvent.click(firstItem);
    expect(screen.queryByRole('group')).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });
});
