import { ar } from './ar';

function getNestedValue(obj: Record<string, unknown>, path: string): string {
  return path.split('.').reduce((acc: unknown, key: string) => {
    if (acc && typeof acc === 'object' && key in (acc as Record<string, unknown>)) {
      return (acc as Record<string, unknown>)[key];
    }
    return path;
  }, obj) as string;
}

export function useTranslation() {
  const t = (key: string): string => {
    return getNestedValue(ar as unknown as Record<string, unknown>, key);
  };

  return { t, lang: 'ar' as const };
}
