/**
 * B44 — the manual's diagram cards must shrink at 320px.
 *
 * `Step` and the two transfer-diagram rows were fixed `max-w-[320px]` /
 * `max-w-[520px]`, which is wider than the 272–304px of usable content a 320px
 * viewport leaves after the shell padding, so every diagram overflowed its
 * container. They are now `max-w-full` first, then the intended width from `sm`
 * up.
 *
 * Also: a raw `bg-red-500` legend dot had no `dark:` pair, so it was a near-white
 * speck on a near-black page while the rest of the file is dark-aware.
 */
import { describe, it, expect, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import '@testing-library/jest-dom';

import {
  TransferDiagram,
  RequisitionDiagram,
  LoginDiagram,
} from '../components/ManualDiagrams';

afterEach(() => cleanup());

describe('ManualDiagrams responsive width', () => {
  it('every step card can shrink below its nominal width', () => {
    const { container } = render(<TransferDiagram />);

    const cards = Array.from(container.querySelectorAll<HTMLElement>('div.sm\\:max-w-\\[320px\\]'));
    expect(cards.length).toBeGreaterThan(0);

    for (const card of cards) {
      // `max-w-full` FIRST is what allows the card to shrink; a bare
      // `max-w-[320px]` cannot, because the fixed maximum is larger than the
      // available content width.
      expect(card.className).toContain('max-w-full');
      expect(card.className).toContain('sm:max-w-[320px]');
      // …and it must not keep the old unconditional maximum.
      expect(card.className).not.toMatch(/(^|\s)max-w-\[320px\]/);
      expect(card.className).toContain('w-full');
    }
  });

  it('the transfer branch row is also shrinkable', () => {
    const { container } = render(<TransferDiagram />);
    const wide = container.querySelector<HTMLElement>('.sm\\:max-w-\\[520px\\]');
    expect(wide).not.toBeNull();
    expect(wide!.className).toContain('max-w-full');
    expect(wide!.className).toContain('flex-wrap');
  });

  it('does not overflow a 320px-equivalent container', () => {
    const { container } = render(<LoginDiagram />);
    // Every descendant with a fixed maximum must also declare `max-w-full`.
    const fixed = Array.from(container.querySelectorAll<HTMLElement>('[class*="max-w-["]'));
    for (const el of fixed) {
      expect(el.className).toContain('max-w-full');
    }
  });
});

describe('ManualDiagrams dark mode', () => {
  it('gives every status legend dot a dark variant', () => {
    const { container } = render(<RequisitionDiagram />);
    const dots = Array.from(container.querySelectorAll<HTMLElement>('span.rounded-full.bg-red-500'));
    expect(dots.length).toBeGreaterThan(0);
    for (const dot of dots) {
      // A raw `bg-red-500` is a near-white speck on the near-black dark theme.
      expect(dot.className).toMatch(/dark:bg-red-\d00/);
    }
  });
});
