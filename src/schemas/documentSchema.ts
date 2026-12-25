import { z } from 'zod';
import { DOCUMENT_RETENTION_CLASSES, MIN_DOCUMENT_VERSION } from '../types/firebase/documents';

const RETENTION_CLASS_LABELS: Record<(typeof DOCUMENT_RETENTION_CLASSES)[number], string> = {
  transient: 'مؤقت',
  operational: 'تشغيلي',
  statutory: 'نظامي',
  permanent: 'دائم',
};

export const documentRetentionClassSchema = z.enum(DOCUMENT_RETENTION_CLASSES, {
  message: 'فئة الاحتفاظ غير معروفة',
});

const firestoreTimestampLike = (value: unknown): boolean =>
  typeof value === 'object'
  && value !== null
  && typeof (value as { toDate?: unknown }).toDate === 'function';

export const documentLifecycleSchema = z
  .object({
    retentionClass: documentRetentionClassSchema,
    version: z.coerce.number().int().min(MIN_DOCUMENT_VERSION, 'رقم النسخة يجب أن يكون 1 فأكثر'),
    expiresAt: z
      .custom<Date | string | number | { toDate(): Date }>(
        (value) =>
          value instanceof Date
          || typeof value === 'string'
          || typeof value === 'number'
          || firestoreTimestampLike(value),
        { message: 'تاريخ الانتهاء غير صالح' },
      )
      .optional(),
  })
  .superRefine((value, ctx) => {
    if (value.retentionClass === 'permanent' && value.expiresAt !== undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['expiresAt'],
        message: 'النسخة الدائمة لا تقبل تاريخ انتهاء',
      });
    }
  });

export type DocumentLifecycleFormData = z.infer<typeof documentLifecycleSchema>;

export const documentRetentionClassLabel = (value: string): string =>
  RETENTION_CLASS_LABELS[value as keyof typeof RETENTION_CLASS_LABELS] ?? value;
