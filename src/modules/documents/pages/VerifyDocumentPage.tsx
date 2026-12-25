import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Link, useSearchParams } from 'react-router-dom';
import { parseVerificationPayload, type VerificationPayload } from '../../../lib/document/verificationLink';
import { isPhoneDevice } from '../../../lib/device';
import { arDateTime, fmtNum } from '../../../lib/arLocale';
import { verifyDocument, type DocumentVerifyResult } from '../services/documentVerifyApi';
import { toUserMessage } from '../../../lib/errorMessages';
import { verifyDocumentSchema, type VerifyDocumentData } from '../../../schemas/stocktakeRoleRequisitionSchema';

/**
 * PUBLIC document verification.
 *
 * Two ways in:
 *  - the QR printed on the document is a link to this page with `?export=&hash=`,
 *    so opening it verifies immediately;
 *  - anything else (a legacy QR that is plain text, or the hash copied from the
 *    footer) is pasted into the field and parsed by
 *    `parseVerificationPayload`.
 *
 * The verdict comes from the server: it looks the hash up in the export audit
 * trail. This page never decides "valid" from the document alone.
 */

type Phase =
  | { kind: 'idle' }
  | { kind: 'checking' }
  | { kind: 'done'; result: DocumentVerifyResult; payload: VerificationPayload }
  | { kind: 'error'; message: string };

const CARD = 'rounded-warm-lg border border-light-outline-variant bg-light-surface-container-lowest p-4 dark:border-dark-outline-variant dark:bg-dark-surface-container';

function Verdict({ phase }: { phase: Phase }) {
  if (phase.kind === 'checking') {
    return <p role="status" className="text-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">جارٍ التحقق…</p>;
  }
  if (phase.kind === 'error') {
    const message = phase.message;
    return <p role="alert" className="rounded-warm-md border border-light-error/40 bg-light-error-container p-4 text-sm text-light-on-error-container dark:border-dark-error/40 dark:bg-dark-error-container dark:text-dark-on-error-container">{message}</p>;
  }
  if (phase.kind !== 'done') return null;

  const { result, payload } = phase;

  if (result.verified) {
    const rows: Array<[string, string]> = [
      ['رقم التصدير', result.exportId ?? payload.exportId ?? 'غير مسجّل في السجل'],
      ['التقرير', result.reportName],
      ['الشركة', result.companyName ?? '—'],
      ['تاريخ الإصدار', result.generatedAt ? arDateTime(result.generatedAt) : '—'],
      ['الصيغة', result.exportFormat ?? '—'],
      ['عدد الصفوف', result.rowCount === null ? '—' : fmtNum(result.rowCount)],
    ];
    return (
      <section aria-live="polite" className={`${CARD} border-light-success/50 bg-light-success-container/40 dark:border-dark-success/50 dark:bg-dark-success-container/30`}>
        <h2 className="flex items-center gap-2 font-warm-headline text-warm-title-md text-light-success dark:text-dark-success">
          <span aria-hidden="true">✓</span> المستند موثّق
        </h2>
        <p className="mt-1 font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
          البصمة موجودة في سجل التدقيق ورقم التصدير مطابق. المستند صادر من النظام بهذا المحتوى.
        </p>
        <dl className="mt-3 grid gap-2 sm:grid-cols-2">
          {rows.map(([label, value]) => (
            <div key={label} className="flex items-baseline justify-between gap-2 rounded-warm bg-light-surface-container-lowest px-3 py-2 text-sm dark:bg-dark-surface-container">
              <dt className="shrink-0 text-light-on-surface-variant dark:text-dark-on-surface-variant">{label}</dt>
              <dd className="min-w-0 truncate font-medium" title={value}>{value}</dd>
            </div>
          ))}
        </dl>
      </section>
    );
  }

  if (result.reason === 'export_id_mismatch') {
    return (
      <section aria-live="polite" className={`${CARD} border-light-error/50 bg-light-error-container/40 dark:border-dark-error/50 dark:bg-dark-error-container/30`}>
        <h2 className="flex items-center gap-2 font-warm-headline text-warm-title-md text-light-error dark:text-dark-error">
          <span aria-hidden="true">⚠</span> رقم التصدير لا يطابق البصمة
        </h2>
        <p className="mt-1 font-warm-body text-warm-body-sm text-light-on-surface dark:text-dark-on-surface">
          البصمة موجودة في سجل التدقيق لكن تحت رقم تصدير آخر. الرمز أو أحد البيانات المطبوعة لا يخص هذا المستند — لا تعتمد على هذه النسخة.
        </p>
      </section>
    );
  }

  return (
    <section aria-live="polite" className={`${CARD} border-light-warning/50 bg-light-warning-container/40 dark:border-dark-warning/50 dark:bg-dark-warning-container/30`}>
      <h2 className="flex items-center gap-2 font-warm-headline text-warm-title-md text-light-warning dark:text-dark-warning">
        <span aria-hidden="true">؟</span> لم يُعثر على المستند في سجل التدقيق
      </h2>
      <p className="mt-1 font-warm-body text-warm-body-sm text-light-on-surface dark:text-dark-on-surface">
        تأكد من وضوح الرمز أو أدخل البصمة كاملة (٦٤ حرفًا). المستندات الصادرة قبل تفعيل التحقق قد لا تكون مسجّلة في السجل.
      </p>
    </section>
  );
}

export default function VerifyDocumentPage() {
  const [searchParams] = useSearchParams();
  const form = useForm<VerifyDocumentData>({
    resolver: zodResolver(verifyDocumentSchema),
    defaultValues: '',
  });
  const phone = isPhoneDevice();

  // The deep link from the printed QR is DERIVED, not stored:
  // /verify?export=…&hash=…
  const deepLink = useMemo(() => {
    const hash = searchParams.get('hash');
    if (!hash) return null;
    const exportId = searchParams.get('export');
    return parseVerificationPayload(
      `/verify?hash=${encodeURIComponent(hash)}${exportId ? `&export=${encodeURIComponent(exportId)}` : ''}`,
    );
  }, [searchParams]);
  const hasDeepLink = searchParams.get('hash') !== null;

  // The initial phase already reflects the deep link, so the effect below never
  // has to set state synchronously (which this repo's lint rules forbid).
  const [phase, setPhase] = useState<Phase>(() => {
    if (!hasDeepLink) return { kind: 'idle' };
    return deepLink
      ? { kind: 'checking' }
      : { kind: 'error', message: 'رابط التحقق يحتوي على بصمة غير صالحة.' };
  });
  const autoRan = useRef(false);

  const parsed = useMemo(() => parseVerificationPayload(form.watch('value')), [form]);

  const verify = useCallback(async (payload: VerificationPayload) => {
    try {
      const result = await verifyDocument({ exportId: payload.exportId, sha256: payload.sha256 });
      setPhase({ kind: 'done', result, payload });
    } catch (error) {
      setPhase({
        kind: 'error',
        message: toUserMessage(error, { fallback: 'تعذّر إتمام التحقق. تحقق من الاتصال وحاول مجددًا.' }),
      });
    }
  }, []);

  useEffect(() => {
    if (autoRan.current || !deepLink) return;
    autoRan.current = true;
    void verify(deepLink);
  }, [deepLink, verify]);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const valid = await form.trigger();
    if (!valid) return;
    if (!parsed) return;
    setPhase({ kind: 'checking' });
    void verify(parsed);
  };

  return (
    <div className="stitch-warm flex min-h-[100dvh] flex-col bg-light-surface font-warm-body text-light-on-surface dark:bg-dark-surface dark:text-dark-on-surface">
      <header className="border-b border-light-outline-variant bg-light-surface-container-low px-4 py-4 dark:border-dark-outline-variant dark:bg-dark-surface-container-low">
        <div className="mx-auto flex w-full max-w-2xl items-center gap-3">
          <div aria-hidden="true" className="flex h-10 w-10 items-center justify-center rounded-warm bg-light-primary font-warm-headline text-warm-title-md text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary">
            ح
          </div>
          <div className="min-w-0">
            <h1 className="font-warm-headline text-warm-title-lg">التحقق من مستند</h1>
            <p className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              امسح رمز QR المطبوع على المستند أو الصق محتواه للتحقق من صدوره.
            </p>
          </div>
        </div>
      </header>

      <main className="mx-auto w-full max-w-2xl flex-1 space-y-4 px-4 py-6">
        {phone && (
          <Link
            to="/verify/scan"
            className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-warm bg-light-primary px-4 font-warm-label text-warm-label-lg text-light-on-primary transition-colors hover:bg-light-primary-container dark:bg-dark-primary dark:text-dark-on-primary dark:hover:bg-dark-primary-container"
          >
            <span aria-hidden="true">▣</span>
            امسح رمز QR بكاميرا الهاتف
          </Link>
        )}

        <form onSubmit={handleSubmit} className={`${CARD} space-y-3`}>
          <label htmlFor="verify-input" className="block font-warm-label text-warm-label-lg">
            محتوى رمز QR أو بصمة SHA-256
          </label>
          <textarea
            id="verify-input"
            rows={3}
            {...form.register('value')}
            placeholder="الصق رابط التحقق، أو نص الرمز، أو البصمة المطبوعة…"
            className="w-full rounded-warm border border-light-outline-variant bg-light-surface-container-lowest px-3 py-2 font-mono text-xs text-light-on-surface placeholder:text-light-on-surface-variant focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface dark:placeholder:text-dark-on-surface-variant dark:focus-visible:ring-dark-primary"
          />
          {form.watch('value').trim() !== '' && (
            parsed ? (
              <p className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                تم التعرف على {parsed.exportId ? <>رقم التصدير <bdi dir="ltr" className="font-mono">{parsed.exportId}</bdi> · </> : null}
                البصمة <bdi dir="ltr" className="font-mono">{parsed.sha256.slice(0, 16)}…</bdi>
              </p>
            ) : (
              <p role="alert" className="font-warm-body text-warm-body-sm text-light-error dark:text-dark-error">
                لم أتعرف على بصمة SHA-256 صالحة في النص. الصق الرمز كاملًا أو البصمة (٦٤ حرفًا).
              </p>
            )
          )}
          <button
            type="submit"
            disabled={!parsed || phase.kind === 'checking'}
            className="min-h-[44px] rounded-warm bg-light-primary px-4 font-warm-label text-warm-label-lg text-light-on-primary transition-colors hover:bg-light-primary-container disabled:cursor-not-allowed disabled:opacity-50 dark:bg-dark-primary dark:text-dark-on-primary dark:hover:bg-dark-primary-container"
          >
            تحقق من المستند
          </button>
        </form>

        <Verdict phase={phase} />
      </main>
    </div>
  );
}
