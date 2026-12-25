export function canonicalValue(value: unknown): string {
  if (value === null) return 'null';
  if (value === undefined) return 'undefined';
  if (Array.isArray(value)) return `[${value.map((entry) => canonicalValue(entry)).join(',')}]`;
  if (value instanceof Date) return `"${value.toISOString()}"`;
  if (typeof value === 'object') {
    const record = value as Record<string, unknown>;
    const millis = (record as { toMillis?: unknown }).toMillis;
    if (typeof millis === 'function') {
      return `"timestamp:${(millis as () => number).call(record)}"`;
    }
    const keys = Object.keys(record)
      .filter((key) => record[key] !== undefined)
      .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${keys.map((key) => `${JSON.stringify(key)}:${canonicalValue(record[key])}`).join(',')}}`;
  }
  if (typeof value === 'number') {
    return Number.isFinite(value) ? JSON.stringify(value) : `"${String(value)}"`;
  }
  return JSON.stringify(value);
}
