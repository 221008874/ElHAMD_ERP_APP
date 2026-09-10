import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import { axe, toHaveNoViolations } from 'jest-axe';
import { ActionsMenu } from './ActionsMenu';
import { describe, test, beforeEach, afterEach, vi } from 'vitest';
import '@testing-library/jest-dom';

expect.extend(toHaveNoViolations);

beforeEach(() => {
  cleanup();
});

afterEach(() => {
  cleanup();
});

const items = [
  { label: 'موافقة', onClick: vi.fn() },
  { label: 'إلغاء', onClick: vi.fn(), variant: 'destructive' as const },
];

describe('ActionsMenu accessibility', () => {
  test('passes axe checks when closed and when open', async () => {
    // Mirror real usage: the menu lives inside a landmark (table <main>),
    // so landmark-scoped axe rules see it as landmark-contained content.
    const { container } = render(
      <main>
        <ActionsMenu items={items} />
      </main>,
    );
    expect(await axe(container)).toHaveNoViolations();
    fireEvent.click(screen.getByRole('button', { name: 'الإجراءات' }));
    expect(await axe(document.body)).toHaveNoViolations();
  });

  test('trigger exposes expanded state', () => {
    render(<ActionsMenu items={items} />);
    const trigger = screen.getByRole('button', { name: 'الإجراءات' });
    expect(trigger).toHaveAttribute('aria-haspopup', 'menu');
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(trigger);
    expect(trigger).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('menu')).toBeInTheDocument();
  });

  test('choosing an item fires its action and closes the menu', () => {
    const onApprove = vi.fn();
    render(<ActionsMenu items={[{ label: 'موافقة', onClick: onApprove }]} />);
    fireEvent.click(screen.getByRole('button', { name: 'الإجراءات' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'موافقة' }));
    expect(onApprove).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
  });

  test('escape closes the menu and returns focus to the trigger', () => {
    render(<ActionsMenu items={items} />);
    const trigger = screen.getByRole('button', { name: 'الإجراءات' });
    fireEvent.click(trigger);
    expect(screen.getByRole('menu')).toBeInTheDocument();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });

  test('disabled items are exposed as disabled', () => {
    render(
      <ActionsMenu
        items={[{ label: 'موافقة', onClick: vi.fn(), disabled: true }]}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'الإجراءات' }));
    expect(screen.getByRole('menuitem', { name: 'موافقة' })).toBeDisabled();
  });
});
