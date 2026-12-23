/**
 * Rules <-> permission catalog drift.
 *
 * `firestore.rules` gates every collection on string permission keys, and roles
 * can only ever hold keys from `src/constants/permissions`. Nothing connected
 * the two files, so the ruleset could name a permission that the catalog does
 * not define -- a gate that can never be satisfied, i.e. a silently dead
 * collection -- or the catalog could grow a permission that no rule ever
 * consults, which is the "inert permission" class the data-integrity register
 * (F-02) records.
 *
 * This guard covers the VOCABULARY, not the per-collection decision: it proves
 * both sides spell the same keys and that every key the rules ignore has been
 * deliberately classified. Proving that a given collection's rule grants
 * exactly what its service requires is a different (and much larger) question.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { ALL_PERMISSIONS } from '../../constants/permissions';

const ROOT = resolve(__dirname, '../../..');

const PERMISSION_LITERAL = /'([a-z]+:[a-z]+)'/g;

/**
 * Permission keys inside calls to `names`, e.g. hasPerm('sales:read') or
 * hasAllPerms(['sales:write', 'inventory:write']).
 *
 * Scoped to the call arguments on purpose: a bare 'a:b' literal scan also picks
 * up module specifiers such as 'node:http'.
 *
 * COMMENTS are stripped first. Prose like "a bare `hasPerm('inventory:write')`
 * let any holder …" contains the call syntax without a guaranteed closing
 * paren, and an unbalanced one made the depth count swallow every later call —
 * so a permission that IS consulted could be classified as inert depending on
 * how the comment around it was worded.
 */
function stripComments(source: string): string {
  return source.replace(/\/\/[^\n]*/g, '');
}

function permissionLiteralsIn(source: string, names: readonly string[]): Set<string> {
  const text = stripComments(source);
  const found = new Set<string>();
  for (const name of names) {
    let index = text.indexOf(`${name}(`);
    while (index !== -1) {
      const start = index + name.length + 1;
      let depth = 1;
      let i = start;
      for (; i < text.length && depth > 0; i++) {
        if (text[i] === '(') depth++;
        else if (text[i] === ')') depth--;
      }
      const args = text.slice(start, i - 1);
      for (const match of args.matchAll(PERMISSION_LITERAL)) found.add(match[1]!);
      index = text.indexOf(`${name}(`, i);
    }
  }
  return found;
}

const RULES_CALLS = ['hasPerm', 'hasAnyPerm', 'hasAllPerms'] as const;
const API_CALLS = ['requirePermission', 'requireAllPermissions', 'roleGrants'] as const;

function apiSources(dir: string): string[] {
  const out: string[] = [];
  const walk = (d: string) => {
    for (const entry of readdirSync(d)) {
      const full = join(d, entry);
      if (statSync(full).isDirectory()) walk(full);
      else if (entry.endsWith('.ts')) out.push(full);
    }
  };
  walk(dir);
  return out;
}

const catalog = new Set<string>(ALL_PERMISSIONS);
const rulesSource = readFileSync(join(ROOT, 'firestore.rules'), 'utf8');
const rulesPermissions = permissionLiteralsIn(rulesSource, RULES_CALLS);

const apiPermissions = new Set<string>();
for (const file of apiSources(join(ROOT, 'api'))) {
  for (const p of permissionLiteralsIn(readFileSync(file, 'utf8'), API_CALLS)) apiPermissions.add(p);
}

/**
 * Catalog permissions that `firestore.rules` deliberately does not consult.
 * Every entry needs a reason; a new unreferenced permission fails this guard
 * until someone classifies it (and wiring one into the rules fails it too,
 * because the entry then has to be removed).
 */
const INERT_BY_DESIGN: Record<string, string> = {
  'admin:read': 'admin screens are routed on users:/roles:/audit: permissions; no collection gates on it',
  'admin:write': 'same: no collection gates on it',
  'customers:delete': 'customers are soft-deleted through customers:write',
  'products:delete': 'products are soft-deleted through products:write',
  'suppliers:delete': 'suppliers are soft-deleted through suppliers:write',
  'maintenance:read': 'maintenance screens gate on assets:read',
  // `reports:read` used to be here ("enforced by the export function, not by
  // Firestore"); company_settings now also admits it for the report letterhead,
  // so it is consulted and the classification was removed.
  'reports:export': 'enforced by the /api/reports/export function, not by Firestore',
  'users:delete': 'hard deletes are denied in rules; the permission gates the audited soft delete (UsersService.deleteUser) and identity removal through the Admin SDK',
};

describe('firestore.rules permission vocabulary', () => {
  it('names only permissions the catalog enforces', () => {
    const unknown = [...rulesPermissions].filter((p) => !catalog.has(p)).sort();
    expect(unknown).toEqual([]);
  });

  it('is the only place the API functions take their permission names from', () => {
    const unknown = [...apiPermissions].filter((p) => !catalog.has(p)).sort();
    expect(unknown).toEqual([]);
  });

  it('classifies every catalog permission the rules never consult', () => {
    const unreferenced = [...catalog].filter((p) => !rulesPermissions.has(p)).sort();
    expect(unreferenced).toEqual(Object.keys(INERT_BY_DESIGN).sort());
  });

  it('keeps a reason for every classified permission', () => {
    for (const [permission, reason] of Object.entries(INERT_BY_DESIGN)) {
      expect(reason.length, `${permission} needs a reason`).toBeGreaterThan(20);
    }
  });

  it('does not classify a permission that the rules DO consult', () => {
    const stale = Object.keys(INERT_BY_DESIGN).filter((p) => rulesPermissions.has(p));
    expect(stale).toEqual([]);
  });
});
