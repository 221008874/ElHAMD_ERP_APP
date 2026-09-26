import type { PartsUsed } from '../types/firebase/maintenance';

function toFiniteNumber(value: unknown): number | null {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function partLabel(part: PartsUsed): string {
  return part.sparePartCode || part.sparePartId || 'unknown';
}

export function aggregatePartsUsed(parts: readonly PartsUsed[]): PartsUsed[] {
  const byPartId = new Map<string, PartsUsed>();
  const result: PartsUsed[] = [];

  for (const part of parts) {
    const quantity = toFiniteNumber(part.quantity);
    const totalCost = toFiniteNumber(part.totalCost);

    if (quantity === null || quantity <= 0) {
      throw new Error(
        `Invalid quantity for spare part ${partLabel(part)}: quantity must be a number greater than zero`,
      );
    }
    if (totalCost === null || totalCost < 0) {
      throw new Error(
        `Invalid total cost for spare part ${partLabel(part)}: total cost must be a number greater than or equal to zero`,
      );
    }

    if (!part.sparePartId) {
      result.push({ ...part, quantity, totalCost });
      continue;
    }

    const existing = byPartId.get(part.sparePartId);
    if (existing) {
      existing.quantity += quantity;
      existing.totalCost += totalCost;
      continue;
    }

    const copy: PartsUsed = { ...part, quantity, totalCost };
    byPartId.set(part.sparePartId, copy);
    result.push(copy);
  }

  return result;
}

export function assertPositiveConsumptionQuantity(quantity: unknown, label: string): number {
  const parsed = toFiniteNumber(quantity);
  if (parsed === null || parsed <= 0) {
    throw new Error(
      `Invalid quantity for spare part ${label}: quantity must be a number greater than zero`,
    );
  }
  return parsed;
}
