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
    // The open panel is portalled to `document.body` to escape the table's
    // `overflow-x-auto` scroller (see the next suite), which necessarily moves
    // it out of the page's `<main>` landmark. A whole-`document.body` axe run
    // would then report only the panel — as "page content outside a landmark",
    // a best-practice rule about static page structure, not about this menu's
    // own semantics. So the open state is checked against the panel itself,
    // and the surrounding page is re-checked separately.
    expect(await axe(screen.getByRole('menu'))).toHaveNoViolations();
    expect(await axe(container)).toHaveNoViolations();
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

/**
 * The reported defect (Transfers screenshot): the menu was `absolute start-0
 * top-full` inside a `<td>`, inside DataTable's `overflow-x-auto` wrapper. Any
 * `overflow-x` other than `visible` computes `overflow-y` to `auto` as well, so
 * the panel was a scroll-clipped child of the scroll port and could never be
 * seen — clicking "الإجراءات" did nothing at all.
 *
 * jsdom performs no layout, so these tests assert on DOM ancestry and inline
 * styles (which is what the fix actually controls) rather than on geometry.
 */
describe('ActionsMenu escapes the table scroll container', () => {
  function TableHarness() {
    return (
      <main>
        <div data-testid="scroll-port" className="overflow-x-auto">
          <table>
            <tbody>
              <tr>
                <td>
                  <ActionsMenu items={items} />
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </main>
    );
  }

  test('the open menu is portalled to document.body, not into the scroll port', () => {
    render(<TableHarness />);
    fireEvent.click(screen.getByRole('button', { name: 'الإجراءات' }));

    const menu = screen.getByRole('menu');
    // It must be in the document...
    expect(document.body.contains(menu)).toBe(true);
    // ...and NOT a descendant of the clipping ancestor that used to swallow it.
    const scroller = screen.getByTestId('scroll-port');
    expect(scroller.contains(menu)).toBe(false);
    // Nor a descendant of the table cell it is triggered from.
    expect(menu.closest('td')).toBeNull();
  });

  test('the panel is positioned fixed, so no ancestor overflow can clip it', () => {
    render(<TableHarness />);
    fireEvent.click(screen.getByRole('button', { name: 'الإجراءات' }));
    expect(screen.getByRole('menu').style.position).toBe('fixed');
  });

  test('the panel z-index sits above the dialog layer', () => {
    render(<TableHarness />);
    fireEvent.click(screen.getByRole('button', { name: 'الإجراءات' }));
    // `z-[60]` matches SelectField's portalled listbox, so the menu opens over a
    // dialog instead of behind it.
    expect(screen.getByRole('menu').className).toContain('z-[60]');
  });

  test('re-measures on scroll (capture phase) and resize while open', () => {
    const addSpy = vi.spyOn(window, 'addEventListener');
    render(<TableHarness />);
    fireEvent.click(screen.getByRole('button', { name: 'الإجراءات' }));

    const calls = addSpy.mock.calls;
    // `capture: true` on scroll, so scrolling the ANCESTOR table port (not just
    // the window) keeps the panel anchored to its trigger.
    expect(calls.some((c) => c[0] === 'scroll' && c[2] === true)).toBe(true);
    expect(calls.some((c) => c[0] === 'resize')).toBe(true);
    addSpy.mockRestore();
  });
});

describe('ActionsMenu viewport awareness', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  function stubTriggerRect(rect: Partial<DOMRect>) {
    return vi.spyOn(HTMLButtonElement.prototype, 'getBoundingClientRect').mockReturnValue({
      top: 0,
      bottom: 0,
      left: 0,
      right: 0,
      width: 0,
      height: 0,
      x: 0,
      y: 0,
      toJSON: () => ({}),
      ...rect,
    } as DOMRect);
  }

  test('a trigger near the bottom of the viewport flips the menu above it', () => {
    // jsdom's window.innerHeight is 768; a trigger sitting at 700 leaves 28px
    // below, which is not enough for the menu, so it must open upward.
    stubTriggerRect({ top: 700, bottom: 740, left: 100, right: 140, width: 40, height: 40 });
    render(<ActionsMenu items={items} />);
    fireEvent.click(screen.getByRole('button', { name: 'الإجراءات' }));

    const menu = screen.getByRole('menu');
    expect(menu.style.top).toBe('');
    expect(menu.style.bottom).toBe('72px');
    expect(Number.parseFloat(menu.style.maxHeight)).toBeGreaterThan(0);
  });

  test('a trigger with room below opens downward', () => {
    stubTriggerRect({ top: 100, bottom: 140, left: 100, right: 140, width: 40, height: 40 });
    render(<ActionsMenu items={items} />);
    fireEvent.click(screen.getByRole('button', { name: 'الإجراءات' }));

    const menu = screen.getByRole('menu');
    expect(menu.style.top).toBe('144px');
    expect(menu.style.bottom).toBe('');
  });

  test('a trigger on the far edge is clamped inside the viewport', () => {
    // In RTL the last table column renders on the LEFT edge of the screen, so an
    // unclamped `left: 0` anchor plus the panel width runs off-screen.
    stubTriggerRect({ top: 100, bottom: 140, left: 2, right: 42, width: 40, height: 40 });
    render(<ActionsMenu items={items} />);
    fireEvent.click(screen.getByRole('button', { name: 'الإجراءات' }));

    // Clamped to the 8px gutter rather than the trigger's 2px.
    expect(screen.getByRole('menu').style.left).toBe('8px');
  });
});

describe('ActionsMenu keyboard interaction', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const keyboardItems = [
    { label: 'موافقة', onClick: vi.fn() },
    { label: 'اعتماد المرحلة', onClick: vi.fn(), disabled: true },
    { label: 'إلغاء', onClick: vi.fn(), variant: 'destructive' as const },
  ];

  test('opening the menu moves focus to the first enabled item', () => {
    render(<ActionsMenu items={keyboardItems} />);
    fireEvent.click(screen.getByRole('button', { name: 'الإجراءات' }));
    expect(screen.getByRole('menuitem', { name: 'موافقة' })).toHaveFocus();
  });

  test('ArrowDown and ArrowUp rove between enabled items, skipping disabled ones', () => {
    render(<ActionsMenu items={keyboardItems} />);
    fireEvent.click(screen.getByRole('button', { name: 'الإجراءات' }));

    const first = screen.getByRole('menuitem', { name: 'موافقة' });
    const last = screen.getByRole('menuitem', { name: 'إلغاء' });
    expect(first).toHaveFocus();

    // The disabled middle item is skipped entirely.
    fireEvent.keyDown(first, { key: 'ArrowDown' });
    expect(last).toHaveFocus();

    // Wraps back to the first item from the end.
    fireEvent.keyDown(last, { key: 'ArrowDown' });
    expect(first).toHaveFocus();

    fireEvent.keyDown(first, { key: 'ArrowUp' });
    expect(last).toHaveFocus();
  });

  test('Home and End jump to the first and last enabled items', () => {
    render(<ActionsMenu items={keyboardItems} />);
    fireEvent.click(screen.getByRole('button', { name: 'الإجراءات' }));

    const first = screen.getByRole('menuitem', { name: 'موافقة' });
    const last = screen.getByRole('menuitem', { name: 'إلغاء' });

    fireEvent.keyDown(last, { key: 'Home' });
    expect(first).toHaveFocus();
    fireEvent.keyDown(first, { key: 'End' });
    expect(last).toHaveFocus();
  });

  test('Tab closes the menu', () => {
    render(<ActionsMenu items={items} />);
    fireEvent.click(screen.getByRole('button', { name: 'الإجراءات' }));
    expect(screen.getByRole('menu')).toBeInTheDocument();
    fireEvent.keyDown(document, { key: 'Tab' });
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
  });

  test('Escape from inside the menu closes it and restores focus to the trigger', () => {
    render(<ActionsMenu items={keyboardItems} />);
    const trigger = screen.getByRole('button', { name: 'الإجراءات' });
    fireEvent.click(trigger);
    fireEvent.keyDown(screen.getByRole('menuitem', { name: 'موافقة' }), { key: 'Escape' });
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });

  test('the Escape keydown listener is registered in the capture phase', () => {
    // `FormDialog` / `ConfirmDialog` discard themselves on a `document` Escape.
    // Both handlers sit on the same node, so only a CAPTURE-phase listener that
    // calls `stopPropagation` can stop the dialog from closing along with the
    // menu. Asserted structurally so the registration cannot silently regress.
    const addSpy = vi.spyOn(document, 'addEventListener');
    render(<ActionsMenu items={items} />);
    fireEvent.click(screen.getByRole('button', { name: 'الإجراءات' }));

    const keydown = addSpy.mock.calls.find((c) => c[0] === 'keydown');
    expect(keydown).toBeDefined();
    expect(keydown![2]).toBe(true);
    addSpy.mockRestore();
  });
});

describe('ActionsMenu dismissal without a full-screen overlay', () => {
  test('there is no full-viewport overlay swallowing the trigger', () => {
    render(<ActionsMenu items={items} />);
    fireEvent.click(screen.getByRole('button', { name: 'الإجراءات' }));

    // The old `fixed inset-0 z-10` dismiss div escaped the scroller and covered
    // the trigger, so the button's own toggle was dead while the menu was open.
    expect(document.querySelector('.fixed.inset-0')).toBeNull();

    // The trigger still toggles the menu closed.
    fireEvent.click(screen.getByRole('button', { name: 'الإجراءات' }));
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
  });

  test('a pointerdown on the trigger counts as inside and does not dismiss', () => {
    render(<ActionsMenu items={items} />);
    const trigger = screen.getByRole('button', { name: 'الإجراءات' });
    fireEvent.click(trigger);
    fireEvent.pointerDown(trigger);
    expect(screen.getByRole('menu')).toBeInTheDocument();
  });

  test('a pointerdown outside the trigger and the panel dismisses the menu', () => {
    render(
      <div>
        <span data-testid="outside">خارج</span>
        <ActionsMenu items={items} />
      </div>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'الإجراءات' }));
    fireEvent.pointerDown(screen.getByTestId('outside'));
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
  });
});

describe('ActionsMenu item labels', () => {
  test('items never break an Arabic label mid-word and keep the 44px touch target', () => {
    render(
      <ActionsMenu items={[{ label: 'اعتماد المرحلة', onClick: vi.fn() }]} />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'الإجراءات' }));
    const item = screen.getByRole('menuitem', { name: 'اعتماد المرحلة' });
    expect(item.className).toContain('whitespace-nowrap');
    expect(item.className).toContain('min-h-[44px]');
  });

  test('the panel is wide enough for a real Arabic action label', () => {
    render(<ActionsMenu items={items} />);
    fireEvent.click(screen.getByRole('button', { name: 'الإجراءات' }));
    const cls = screen.getByRole('menu').className;
    // `w-40` (160px) minus `px-3` left ~136px of text, which wrapped
    // "اعتماد المرحلة" onto two lines.
    expect(cls).toContain('w-56');
    expect(cls).toContain('min-w-[12rem]');
  });
});
