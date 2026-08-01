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
