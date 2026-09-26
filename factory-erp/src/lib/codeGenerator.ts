export interface CodeGeneratorOptions {
  prefix: string;
  pad?: number;
}

const escapeRegex = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function nextCode(existing: Array<string | undefined | null>, { prefix, pad = 3 }: CodeGeneratorOptions): string {
  const pattern = new RegExp(`^${escapeRegex(prefix)}-(\\d+)$`);
  let max = 0;
  for (const code of existing ?? []) {
    if (!code) continue;
    const match = pattern.exec(code);
    if (match && match[1]) {
      max = Math.max(max, Number.parseInt(match[1], 10));
    }
  }
  return `${prefix}-${String(max + 1).padStart(pad, '0')}`;
}

/**
 * The canonical "this code is taken" rejection, thrown by
 * `CodedMasterDataService.createWithAudit`.
 *
 * Declared once so the message the service raises and the test the create form
 * runs against it can never drift apart.
 */
export function codeTakenMessage(codeLabel: string, code: string): string {
  return `${codeLabel} code "${code}" is already in use`;
}

/**
 * True when a create failure is a duplicate-code rejection rather than some
 * other backend problem.
 *
 * Why a form needs this: the auto-generated code is a *suggestion* derived from
 * the codes currently on screen, so it can be stale — the list page may still
 * be loading, or the highest code may live on another page. A stale suggestion
 * collides on save, and a transient toast alone leaves the user staring at a
 * dialog that silently refused to save. Forms use this to attach the rejection
 * to the code field itself, where it stays until the code is corrected.
 */
export function isCodeTakenError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error ?? '');
  return /code\s+"[^"]*"\s+is already in use/i.test(message);
}
