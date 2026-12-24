import { render, screen, cleanup } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, test, expect, afterEach, vi } from 'vitest';
import '@testing-library/jest-dom';

import { TableSkeleton, DashboardSkeleton } from '../../components/feedback/Skeleton';
import { EmptyState } from '../../components/feedback/EmptyState';
import { PageHeader } from '../../components/layout/PageHeader';
import { ThemeToggle } from '../../components/layout/ThemeToggle';

vi.mock('../../stores/themeStore', () => ({
  useThemeStore: (selector: (s: { theme: string; toggleTheme: () => void }) => unknown) =>
    selector({ theme: 'light', toggleTheme: () => {} }),
}));

afterEach(() => cleanup());

function source(relPath: string): string {
  return readFileSync(fileURLToPath(new URL(relPath, import.meta.url)), 'utf8');
}

/**
 * Line comments are stripped before class-literal matching: the fixes are
 * documented with the very class names they remove, and a naive `[\s\S]*?`
 * walk would happily capture the next component's class string instead of the
 * one under test.
 */
function sourceWithoutComments(relPath: string): string {
  return source(relPath)
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/[^\n]*/g, '$1');
}

/** Split a class attribute into the tokens Tailwind actually sees. */
function tokens(className: string): string[] {
  return className.split(/\s+/).filter(Boolean);
}

function classesOf(el: Element | null | undefined): string[] {
  return tokens(el?.getAttribute('class') ?? '');
}

/**
 * `src/components/ui/button.tsx` and `card.tsx` import `cn` through the `@`
 * alias, and `vitest.config.ts` does not declare it (only `vite.config.ts`
 * does), so these two modules cannot be imported by a unit test at all — the
 * transform fails before any mock applies. Their regressions are therefore
 * asserted against the class definitions in source. See the report: the alias
 * belongs in `vitest.config.ts`, which this agent does not own.
 */
describe('Button base class (B13) — source-level', () => {
  const file = sourceWithoutComments('../../components/ui/button.tsx');
  const base = (() => {
    const literal = file.match(/const buttonVariants = cva\([\s\S]*?"([^"]+)"/)?.[1];
    expect(literal, 'button.tsx cva base literal not found').toBeDefined();
    return tokens(literal!);
  })();

  test('does not force shrink-0 on the button itself', () => {
    // A base `shrink-0` meant a row of buttons could only ever overflow, never
    // reflow — the root cause of the header and dialog-footer overflows.
    expect(base).not.toContain('shrink-0');
  });

  test('still prevents an Arabic label from breaking mid-word', () => {
    expect(base).toContain('whitespace-nowrap');
  });

  test('still pins nested icons so they do not squash in a flex row', () => {
    expect(base).toContain('[&_svg]:shrink-0');
  });

  test('no variant or size re-introduces a bare shrink-0', () => {
    // The only `shrink-0` that may remain is the icon-pinning selector form.
    const withoutIconRule = file.replace(/\[&_svg\]:shrink-0/g, '');
    expect(withoutIconRule).not.toMatch(/\bshrink-0\b/);
  });
});

describe('Card (B14) — source-level', () => {
  const card = sourceWithoutComments('../../components/ui/card.tsx');

  test('header reserves a shrinkable title column so the action slot stays on screen', () => {
    const header = card.match(/data-slot="card-header"[\s\S]*?cn\([\s\S]*?'([^']+)'/)?.[1];
    expect(header).toBeDefined();
    expect(header).toContain('min-w-0');
    expect(header).toContain('has-data-[slot=card-action]:grid-cols-[minmax(0,1fr)_auto]');
    // `1fr` (not `minmax(0,1fr)`) let the title's automatic minimum size push
    // the action slot off a narrow card.
    expect(card).not.toContain('grid-cols-[1fr_auto]');
  });

  test('title is shrinkable and truncates', () => {
    const title = card.match(/data-slot="card-title"[\s\S]*?'([^']+)'/)?.[1];
    expect(title).toBeDefined();
    expect(tokens(title!)).toEqual(expect.arrayContaining(['min-w-0', 'truncate']));
  });

  test('footer wraps, so a three-button footer does not overflow a 272px card', () => {
    const footer = card.match(/data-slot="card-footer"[\s\S]*?'([^']+)'/)?.[1];
    expect(footer).toBeDefined();
    expect(tokens(footer!)).toEqual(expect.arrayContaining(['flex-wrap', 'gap-2']));
  });

  test('card padding and gaps soften below sm', () => {
    const root = card.match(/data-slot="card"[\s\S]*?'([^']+)'/)?.[1];
    expect(root).toBeDefined();
    expect(tokens(root!)).toEqual(expect.arrayContaining(['py-4', 'sm:py-6', 'gap-4', 'sm:gap-6']));
  });

  test('content padding softens below sm', () => {
    expect(card).toContain("'min-w-0 px-4 sm:px-6'");
  });
});

describe('Skeleton matches the real grid it stands in for (B16, B17)', () => {
  test('table header cells use the same px-4 py-4 as DataTable, not a fixed h-12', () => {
    const { container } = render(<TableSkeleton rows={2} cols={3} />);
    const headers = container.querySelectorAll('thead th');
    expect(headers).toHaveLength(3);
    headers.forEach((th) => {
      const cls = classesOf(th);
      // h-12 (48px) vs DataTable's px-4 py-4 (~52px) made the grid jump when
      // the real data landed.
      expect(cls).not.toContain('h-12');
      expect(cls).toEqual(expect.arrayContaining(['px-4', 'py-4']));
    });
  });

  test('the skeleton header height matches the real DataTable header height', () => {
    // DataTable's own header cells are `px-4 py-4` (~52px) precisely because a
    // hard `h-12` (48px) used to misalign the grid. The skeleton must use the
    // same padding so nothing jumps when the real rows land.
    const { container } = render(<TableSkeleton rows={1} cols={2} />);
    const skeletonHeader = classesOf(container.querySelector('thead th'));

    const dataTableHeader = sourceWithoutComments('../../components/data-table/DataTable.tsx')
      .match(/'([^']*px-4 py-4[^']*)'/)?.[1];
    expect(dataTableHeader).toBeDefined();
    const realTokens = tokens(dataTableHeader!);

    for (const t of ['px-4', 'py-4', 'text-start', 'align-middle']) {
      expect(skeletonHeader).toContain(t);
      expect(realTokens).toContain(t);
    }
    // Neither side pins a height, so both are content-driven and equal.
    expect(skeletonHeader.filter((c) => /^h-/.test(c))).toHaveLength(0);
    expect(realTokens.filter((c) => /^h-/.test(c))).toHaveLength(0);
  });

  test('dashboard skeleton uses the same sm:/lg: breakpoints as DashboardPage', () => {
    const { container } = render(<DashboardSkeleton />);
    const grids = container.querySelectorAll('.grid');
    expect(grids).toHaveLength(2);
    const [kpiGrid, moduleGrid] = Array.from(grids);
    expect(classesOf(kpiGrid)).toEqual(expect.arrayContaining(['sm:grid-cols-2', 'lg:grid-cols-4']));
    expect(classesOf(kpiGrid).some((c) => c.startsWith('md:'))).toBe(false);
    expect(classesOf(moduleGrid)).toEqual(expect.arrayContaining(['sm:grid-cols-2', 'lg:grid-cols-3']));
    expect(classesOf(moduleGrid).some((c) => c.startsWith('md:'))).toBe(false);
  });
});

describe('EmptyState (B19)', () => {
  test('vertical padding and margin are reduced and made responsive', () => {
    render(<EmptyState title="لا توجد عناصر" />);
    const cls = classesOf(screen.getByText('لا توجد عناصر').closest('div'));
    expect(cls).toEqual(expect.arrayContaining(['py-10', 'sm:py-12', 'my-2']));
    expect(cls).not.toContain('py-16');
    expect(cls).not.toContain('my-4');
  });

  test('the action row wraps and centres', () => {
    render(
      <EmptyState
        title="فارغ"
        action={<button type="button">إجراء مخصص</button>}
        onCreate={() => {}}
      />,
    );
    const row = screen.getByRole('button', { name: 'إضافة عنصر جديد' }).parentElement!;
    expect(classesOf(row)).toEqual(
      expect.arrayContaining(['flex-wrap', 'justify-center', 'gap-2']),
    );
  });

  test('the default create button keeps its Arabic label on one line', () => {
    render(<EmptyState title="فارغ" onCreate={() => {}} />);
    expect(classesOf(screen.getByRole('button', { name: 'إضافة عنصر جديد' }))).toContain(
      'whitespace-nowrap',
    );
  });
});

describe('PageHeader (B4, B5)', () => {
  test('the actions slot wraps and aligns to the inline end from sm up', () => {
    render(
      <PageHeader
        title="طلبات الشراء"
        description="كل طلبات الشراء"
        actions={
          <>
            <button type="button">أمر شراء جديد</button>
            <button type="button">استيراد</button>
            <button type="button">تصدير</button>
          </>
        }
      />,
    );
    const slot = screen.getByRole('button', { name: 'أمر شراء جديد' }).parentElement!;
    expect(classesOf(slot)).toEqual(
      expect.arrayContaining(['flex', 'flex-wrap', 'gap-2', 'justify-start', 'sm:justify-end']),
    );
  });

  test('the title column can shrink and the h1 carries no negative tracking', () => {
    render(
      <PageHeader title="طلبات الشراء" description="كل طلبات الشراء" actions={<button type="button">أ</button>} />,
    );
    const h1 = screen.getByRole('heading', { level: 1 });
    expect(classesOf(h1)).not.toContain('tracking-tight');
    expect(classesOf(h1.parentElement)).toContain('min-w-0');
  });
});

describe('ThemeToggle control height (G-AUDIT)', () => {
  test('matches the h-10 header buttons around it', () => {
    render(<ThemeToggle />);
    const cls = classesOf(screen.getByRole('button'));
    expect(cls).toContain('h-10');
    expect(cls).toContain('w-10');
    expect(cls).not.toContain('h-9');
  });
});

describe('Arabic letter-spacing base (C1)', () => {
  const css = source('../../index.css');

  test('body does not set a negative letter-spacing', () => {
    const bodyRule = css.match(/\nbody \{([^}]*)\}/)?.[1] ?? '';
    expect(bodyRule).toMatch(/letter-spacing:\s*normal/);
    expect(bodyRule).not.toMatch(/letter-spacing:\s*-/);
  });

  test('headings do not set a negative letter-spacing', () => {
    const headingRule = css.match(/h1, h2, h3, h4, h5, h6 \{([^}]*)\}/)?.[1] ?? '';
    expect(headingRule).toMatch(/letter-spacing:\s*normal/);
    expect(headingRule).not.toMatch(/letter-spacing:\s*-/);
  });

  test('no negative em letter-spacing survives anywhere in the stylesheet', () => {
    expect(css).not.toMatch(/letter-spacing:\s*-[\d.]+em/);
  });

  test('the rest of the Arabic typography rules are untouched', () => {
    const bodyRule = css.match(/\nbody \{([^}]*)\}/)?.[1] ?? '';
    expect(bodyRule).toContain('word-break: keep-all');
    expect(bodyRule).toContain('text-wrap: pretty');
    expect(css).toContain('html[dir="rtl"]');
    expect(css).toContain('body.print-doc-open > #root');
  });
});
