import { describe, test, expect } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

/**
 * Static guard for the responsive verification harness.
 *
 * The GEOMETRY assertions live in `audit/responsive-verify.mjs`, which drives a
 * real browser (it needs a layout engine — jsdom has none) and is therefore
 * outside the `unit` vitest project. This suite guards the parts that would
 * silently rot: that the harness still exists, still mounts the REAL shared
 * components rather than a hand-written copy of their classes, and still
 * asserts every one of the eight target viewports and the five headline checks.
 *
 * The anti-regression property that matters: the harness mounts the shipped
 * components, so a change to `ActionsMenu`/`PaginationControls`/`DataTable` is
 * measured, not assumed. When the harness was run against the pre-fix
 * `ActionsMenu` it failed 8/8 with "MENU clipped by overflow-x-auto" — the
 * reported bug, reproduced.
 */
const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..', '..');

const harnessPath = resolve(root, 'audit', 'responsive-verify.mjs');
const fixtureTsx = resolve(root, 'audit', 'fixtures', 'responsive-fixture.tsx');
const fixtureHtml = resolve(root, 'audit', 'responsive-fixture.html');

const harness = readFileSync(harnessPath, 'utf8');
const fixture = readFileSync(fixtureTsx, 'utf8');
const html = readFileSync(fixtureHtml, 'utf8');

describe('responsive verification harness', () => {
  test('harness and fixture entry points exist', () => {
    expect(existsSync(harnessPath)).toBe(true);
    expect(existsSync(fixtureTsx)).toBe(true);
    expect(existsSync(fixtureHtml)).toBe(true);
  });

  test('the html host loads the fixture as a module', () => {
    expect(html).toContain('/audit/fixtures/responsive-fixture.tsx');
    expect(html).toContain('type="module"');
  });

  test('the fixture mounts the REAL shared components, not copies of their classes', () => {
    // The whole point of the harness: geometry measured on shipped code.
    for (const c of [
      'components/data-table/DataTable',
      'components/data-table/ActionsMenu',
      'components/data-table/PaginationControls',
      'components/data-table/TableToolbar',
      'components/feedback/FormDialog',
      'components/feedback/ConfirmDialog',
      'components/master-data/DetailsDrawer',
      'components/layout/PageHeader',
      'components/data-display/StatusBadge',
    ]) {
      expect(fixture).toContain(c);
    }
  });

  test('the fixture reproduces the reported defect shape: a wide table with a row ActionsMenu', () => {
    // The clipping only manifests when the table is WIDER than the scroll port,
    // so the fixture must use a real TanStack table plus the actions column.
    expect(fixture).toContain('useReactTable');
    expect(fixture).toContain("id: 'actions'");
    expect(fixture).toContain('<ActionsMenu');
    // And it must be inside the shell whose `overflow-x-auto` used to clip it.
    expect(fixture).toContain('id="main-content"');
  });

  test('all eight target viewports are covered', () => {
    for (const v of [
      '320x800', '360x800', '390x844', '430x932',
      '768x1024', '1024x768', '1280x800', '1440x900',
    ]) {
      expect(harness).toContain(v);
    }
  });

  test('the five headline checks are asserted', () => {
    // 1. no horizontal page overflow (a table may scroll, the page may not)
    expect(harness).toContain('PAGE H-OVERFLOW');
    // 2. the actions column stays on screen
    expect(harness).toContain('ACTIONS COLUMN off-screen');
    // 3. the menu opens inside the viewport and is clipped by nothing
    expect(harness).toContain('MENU outside viewport');
    expect(harness).toContain('MENU clipped by');
    // 4. the pagination range is not reversed by bidi
    expect(harness).toContain('PAGINATION RANGE reversed');
    // 5. dialogs fit and their footer stays reachable
    expect(harness).toContain('footer unreachable');
    // plus header wrapping and JS errors
    expect(harness).toContain('HEADER wrapped to >1 line');
  });

  test('the menu check detects an overflow ancestor rather than trusting the markup', () => {
    // A harness that only asserted "the menu exists" would have passed against
    // the broken component. It must walk ancestors and inspect computed overflow.
    expect(harness).toContain('clippedBy');
    expect(harness).toMatch(/overflowX\s*\+\s*cs\.overflowY|overflowX \+ cs\.overflowY/);
    expect(harness).toContain('getComputedStyle');
  });
});
