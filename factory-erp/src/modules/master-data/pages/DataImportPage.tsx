import { useMemo, useRef, useState, type ChangeEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import { FileUp, Download, CheckCircle2, AlertTriangle, XCircle, Loader2 } from 'lucide-react';
import { useAuthStore } from '../../../stores/authStore';
import { Permissions } from '../../../constants/permissions';
import { useToast } from '../../../components/feedback/toast/Toast';
import { SelectField } from '../../../components/forms/SelectField';
import {
  buildImportTemplate,
  importTargets,
  previewImport,
  runImport,
  type ImportOutcome,
  type ImportPreview,
  type ImportTargetId,
} from '../../../services/ImportService';
import { buildImportWorkbook, readImportWorkbook } from '../../../lib/importWorkbook';
import { downloadBlob } from '../../../lib/document/exportDocument';
import { toUserMessage } from '../../../lib/errorMessages';

const IMPORT_PERMISSIONS = {
  products: { read: Permissions.PRODUCTS_READ, write: Permissions.PRODUCTS_WRITE },
  customers: { read: Permissions.CUSTOMERS_READ, write: Permissions.CUSTOMERS_WRITE },
  suppliers: { read: Permissions.SUPPLIERS_READ, write: Permissions.SUPPLIERS_WRITE },
  warehouses: { read: Permissions.WAREHOUSES_READ, write: Permissions.WAREHOUSES_WRITE },
};

const STATUS_STYLE: Record<string, { chip: string; label: string; Icon: typeof CheckCircle2 }> = {
  valid: { chip: 'bg-light-success-container text-light-on-success-container dark:bg-dark-success-container dark:text-dark-on-success-container', label: 'جاهز', Icon: CheckCircle2 },
  duplicate: { chip: 'bg-light-warning-container text-light-on-warning-container dark:bg-dark-warning-container dark:text-dark-on-warning-container', label: 'مكرر', Icon: AlertTriangle },
  error: { chip: 'bg-light-error-container text-light-on-error-container dark:bg-dark-error-container dark:text-dark-on-error-container', label: 'خطأ', Icon: XCircle },
};

/**
 * Data import screen.
 *
 * The counterpart of the reports hub: pick what you are importing, drop the CSV,
 * SEE what will happen (valid / duplicate / rejected, per line), then write it.
 * Nothing is written before the preview, and every row goes through the same
 * service the form uses, so permissions, uniqueness and the audit trail are the
 * existing ones.
 */
export default function DataImportPage() {
  const readableTargetIds = useAuthStore((s) => importTargets()
    .filter((t) => s.hasPermission(IMPORT_PERMISSIONS[t.id].read))
    .map((t) => t.id).join(','));
  const targets = useMemo(() => importTargets().filter((t) => readableTargetIds.split(',').includes(t.id)), [readableTargetIds]);
  const [searchParams] = useSearchParams();
  const [targetId, setTargetId] = useState<ImportTargetId>(() => {
    // Deep-link from a master-data page ("استيراد جماعي"), e.g. ?target=products.
    const requested = searchParams.get('target');
    return targets.some((t) => t.id === requested) ? (requested as ImportTargetId) : (targets[0]?.id ?? 'products');
  });
  const [csvText, setCsvText] = useState('');
  const [fileName, setFileName] = useState('');
  const [errorReason, setErrorReason] = useState<string | null>(null);
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [outcome, setOutcome] = useState<ImportOutcome | null>(null);
  const [busy, setBusy] = useState<'read' | 'preview' | 'import' | null>(null);
  const operationActive = useRef(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const { toast } = useToast();
  const user = useAuthStore((s) => s.user);

  const target = targets.find((t) => t.id === targetId);
  const canImport = useAuthStore((s) => !!s.user && s.hasPermission(IMPORT_PERMISSIONS[targetId].write));

  const reset = () => {
    setPreview(null);
    setOutcome(null);
    setProgress(null);
  };

  /**
   * Excel and CSV both land in `csvText`: the preview/import pipeline is the
   * same for both, so an Excel upload is validated and written exactly like a
   * CSV one (no second, looser path).
   */
  const onFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const input = event.target;
    const file = input.files?.[0];
    if (!file || operationActive.current || !target) return;
    operationActive.current = true;
    setBusy('read');
    reset();
    setCsvText('');
    setFileName(file.name);
    setErrorReason(null);
    try {
      if (file.size > 10 * 1024 * 1024) throw new Error('حجم الملف يتجاوز الحد المسموح (10 ميجابايت)');
      const isExcel = /\.(xlsx|xlsm)$/i.test(file.name);
      const isCsv = /\.csv$/i.test(file.name) || file.type.includes('csv') || file.type.startsWith('text/');
      if (!isExcel && !isCsv) {
        throw new Error(`صيغة الملف غير مدعومة: "${file.name}". المسموح: xlsx أو csv.`);
      }
      setCsvText(isExcel ? await readImportWorkbook(await file.arrayBuffer()) : await file.text());
      reset();
    } catch (err) {
      setCsvText('');
      reset();
      setErrorReason(
        toUserMessage(err, {
          fallback: 'تعذّرت قراءة الملف. تأكد أنه ملف Excel أو CSV سليم وأن الورقة الأولى تحتوي على صف عناوين ثم بيانات.',
        }),
      );
      toast({ title: 'تعذّرت قراءة الملف', description: toUserMessage(err), type: 'error' });
    } finally {
      input.value = '';
      operationActive.current = false;
      setBusy(null);
    }
  };

  const downloadExcelTemplate = async () => {
    if (!target) return;
    try {
      const { filename, blob } = await buildImportWorkbook(target);
      downloadBlob(blob, filename);
    } catch (err) {
      toast({ title: 'تعذّر إنشاء القالب', description: toUserMessage(err), type: 'error' });
    }
  };

  const downloadCsvTemplate = () => {
    const blob = new Blob([buildImportTemplate(targetId)], { type: 'text/csv;charset=utf-8;' });
    downloadBlob(blob, `import-${targetId}-template.csv`);
  };

  const doPreview = async () => {
    if (operationActive.current || !target || !csvText) return;
    operationActive.current = true;
    setBusy('preview');
    setOutcome(null);
    setErrorReason(null);
    try {
      setPreview(await previewImport(targetId, csvText));
    } catch (err) {
      toast({ title: 'تعذّرت قراءة الملف', description: toUserMessage(err), type: 'error' });
      setPreview(null);
      // A parser error is English and carries "(line N)": keep the line number
      // in the localized reason so the operator knows where to look.
      const line = /\(line (\d+)\)/.exec(err instanceof Error ? err.message : '')?.[1];
      setErrorReason(
        toUserMessage(err, {
          fallback: line
            ? `تعذّرت قراءة الملف كجدول عند السطر ${line}. تحقق من الأعمدة والفواصل في ذلك الصف.`
            : 'تعذّرت قراءة الملف كجدول. تأكد من وجود صف عناوين وعدم تكرار اسم عمود.',
        }),
      );
    } finally {
      operationActive.current = false;
      setBusy(null);
    }
  };

  const doImport = async () => {
    if (!user || !target || !canImport || !preview?.validCount || operationActive.current) return;
    operationActive.current = true;
    setBusy('import');
    setErrorReason(null);
    setProgress({ done: 0, total: preview?.validCount ?? 0 });
    try {
      const result = await runImport(
        targetId,
        csvText,
        { userId: user.id, userEmail: user.email ?? '' },
        (done, total) => setProgress({ done, total }),
      );
      setOutcome(result);
      // Clear the loaded file: importing it twice would create duplicates,
      // because a file without a code column gets a fresh generated code per
      // row on every import. The outcome below keeps the per-line report.
      setPreview(null);
      setCsvText('');
      setFileName('');
      toast({
        title: 'انتهى الاستيراد',
        description: `تم إنشاء ${result.created} سجل${result.failed.length ? ` · فشل ${result.failed.length}` : ''}`,
        type: result.failed.length ? 'warning' : 'success',
      });
    } catch (err) {
      toast({ title: 'تعذّر الاستيراد', description: toUserMessage(err), type: 'error' });
      setErrorReason(
        toUserMessage(err, { fallback: 'تعذّر تنفيذ الاستيراد. تحقق من الصلاحيات والاتصال ثم أعد المحاولة.' }),
      );
    } finally {
      operationActive.current = false;
      setBusy(null);
    }
  };

  const rowsToShow = (preview?.rows ?? []).slice(0, 50);
  /**
   * Why rows will be refused, grouped. The per-row table already carries the
   * message, but it is capped at 50 rows and does not say which reason is the
   * common one; this is the summary the operator acts on.
   */
  const rejectionReasons = useMemo(() => {
    const counts = new Map<string, number>();
    for (const row of preview?.rows ?? []) {
      if (row.status === 'valid') continue;
      const reason = `${row.status === 'duplicate' ? 'مكرر' : 'خطأ'}: ${row.message ?? 'سبب غير معروف'}`;
      counts.set(reason, (counts.get(reason) ?? 0) + 1);
    }
    return [...counts.entries()].sort((a, b) => b[1] - a[1]);
  }, [preview]);
  const refusedCount = (preview?.errorCount ?? 0) + (preview?.duplicateCount ?? 0);

  if (!target) return <p role="alert">لا تملك صلاحية قراءة أي نوع من بيانات الاستيراد</p>;

  return (
    <div className="stitch-warm flex flex-col gap-gutter-lg bg-light-surface font-warm-body text-light-on-surface dark:bg-dark-surface dark:text-dark-on-surface">
      <header className="flex flex-wrap items-start justify-between gap-gutter-md">
        <div className="min-w-0">
          <h1 className="font-warm-headline text-warm-headline-lg">استيراد البيانات</h1>
          <p className="mt-gutter-xs font-warm-body text-warm-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
            استيراد ملف Excel أو CSV إلى البيانات الرئيسية. يتم التحقق من كل صف بنفس قواعد النماذج، ولا يُكتب أي سجل قبل المعاينة.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-gutter-sm">
          <button
            type="button"
            onClick={() => void downloadExcelTemplate()}
            className="inline-flex min-h-[44px] items-center gap-gutter-xs rounded-warm bg-light-primary px-gutter-md font-warm-label text-warm-label-md text-light-on-primary transition-colors hover:bg-light-primary-container dark:bg-dark-primary dark:text-dark-on-primary dark:hover:bg-dark-primary-container"
          >
            <Download className="h-4 w-4" aria-hidden="true" />
            تنزيل قالب Excel — {target.label}
          </button>
          <button
            type="button"
            onClick={downloadCsvTemplate}
            className="inline-flex min-h-[44px] items-center gap-gutter-xs rounded-warm border border-light-outline-variant bg-light-surface-container-lowest px-gutter-md font-warm-label text-warm-label-md text-light-on-surface transition-colors hover:bg-light-surface-container dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface dark:hover:bg-dark-surface-container-high"
          >
            CSV
          </button>
        </div>
      </header>

      <section className="grid gap-gutter-lg rounded-warm-lg border border-light-outline-variant bg-light-surface-container-lowest p-gutter-lg dark:border-dark-outline-variant dark:bg-dark-surface-container md:grid-cols-2">
        <SelectField
          label="نوع البيانات"
          value={targetId}
          onChange={(e) => { setTargetId(e.target.value as ImportTargetId); setCsvText(''); setFileName(''); setErrorReason(null); reset(); }}
          options={targets.map((t) => ({ value: t.id, label: t.label }))}
          disabled={busy !== null}
        />

        <div className="flex flex-col gap-2">
          <label htmlFor="import-file" className="font-warm-label text-warm-label-lg">ملف Excel أو CSV</label>
          <input
            id="import-file"
            type="file"
            accept=".csv,.xlsx,.xlsm,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            onChange={(e) => void onFile(e)}
            disabled={busy !== null}
            className="min-h-[44px] w-full rounded-warm border border-light-outline-variant bg-light-surface-container-lowest px-3 py-2 font-warm-body text-warm-body-sm file:me-3 file:rounded-warm file:border-0 file:bg-light-surface-container file:px-3 file:py-1.5 file:font-warm-label file:text-warm-label-sm dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface dark:file:bg-dark-surface-container-high"
          />
          <span className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
            الصيغ المدعومة: xlsx أو csv. تُقرأ ورقة العمل الأولى فقط.
          </span>
          {fileName && (
            <span className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              {fileName} · {csvText.length} حرف
            </span>
          )}
        </div>

        {/* Persistent refusal reason: a toast disappears, but the operator has
            to be able to read WHY the file was refused while fixing it. */}
        {errorReason && (
          <div
            role="alert"
            className="flex items-start gap-gutter-sm rounded-warm-md border border-light-error/40 bg-light-error-container/40 p-gutter-md font-warm-body text-warm-body-sm text-light-on-error-container dark:border-dark-error/40 dark:bg-dark-error-container/40 dark:text-dark-on-error-container md:col-span-2"
          >
            <XCircle className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
            <div className="min-w-0">
              <p className="font-warm-label text-warm-label-lg">لم يُقبل الملف أو المحتوى</p>
              <p className="mt-1">{errorReason}</p>
              <p className="mt-1 text-light-on-surface-variant dark:text-dark-on-surface-variant">
                صحّح السبب ثم أعد رفع الملف أو الصق المحتوى من جديد.
              </p>
            </div>
          </div>
        )}

        <div className="md:col-span-2">
          <label htmlFor="import-paste" className="font-warm-label text-warm-label-lg">أو الصق محتوى CSV</label>
          <textarea
            id="import-paste"
            value={csvText}
            disabled={busy !== null}
            onChange={(e) => { setCsvText(e.target.value); setErrorReason(null); reset(); }}
            rows={6}
            dir="ltr"
            className="mt-2 w-full rounded-warm border border-light-outline-variant bg-light-surface-container-lowest p-3 font-warm-mono text-warm-mono-sm text-light-on-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface dark:focus-visible:ring-dark-primary"
            placeholder={target.columns.filter((c) => !c.omitFromTemplate).map((c) => c.header).join(',')}
          />
        </div>

        <div className="md:col-span-2">
          <details className="rounded-warm border border-light-outline-variant p-3 dark:border-dark-outline-variant">
            <summary className="cursor-pointer font-warm-label text-warm-label-md">الأعمدة المتوقعة</summary>
            <p className="mt-1 font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              قالب Excel يتضمن الأعمدة التي تُدخلها يدويًا فقط؛ الأكواد والمعرّفات تُولَّد تلقائيًا عند الحفظ.
            </p>
            <ul className="mt-2 grid gap-1 sm:grid-cols-2">
              {target.columns.map((c) => (
                <li key={c.header} className="font-warm-body text-warm-body-sm">
                  <span className="font-warm-mono text-warm-mono-sm" dir="ltr">{c.header}</span>
                  {' — '}{c.label}{c.note ? ` (${c.note})` : c.required ? ' (مطلوب)' : ' (اختياري)'}
                </li>
              ))}
            </ul>
          </details>
        </div>

        <div className="flex flex-wrap gap-2 md:col-span-2">
          <button
            type="button"
            onClick={() => void doPreview()}
            disabled={!csvText || busy !== null}
            className="inline-flex min-h-[44px] items-center gap-gutter-xs rounded-warm bg-light-primary px-gutter-lg font-warm-label text-warm-label-md text-light-on-primary transition-colors hover:bg-light-primary-container disabled:opacity-50 dark:bg-dark-primary dark:text-dark-on-primary dark:hover:bg-dark-primary-container"
          >
            {busy === 'preview' ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <FileUp className="h-4 w-4" aria-hidden="true" />}
            معاينة
          </button>
          <button
            type="button"
            onClick={() => void doImport()}
            disabled={!canImport || !preview || preview.validCount === 0 || busy !== null}
            className="inline-flex min-h-[44px] items-center gap-gutter-xs rounded-warm border border-light-outline-variant px-gutter-lg font-warm-label text-warm-label-md transition-colors hover:bg-light-surface-container disabled:opacity-50 dark:border-dark-outline-variant dark:hover:bg-dark-surface-container-high"
          >
            {busy === 'import' ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <CheckCircle2 className="h-4 w-4" aria-hidden="true" />}
            استيراد {preview ? `(${preview.validCount})` : ''}
          </button>
          {progress && busy === 'import' && (
            <span className="self-center font-warm-mono text-warm-mono-sm" dir="ltr">
              {progress.done} / {progress.total}
            </span>
          )}
        </div>
      </section>

      {preview && (
        <section className="flex flex-col gap-gutter-md">
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded-warm bg-light-success-container px-3 py-1 font-warm-label text-warm-label-sm text-light-on-success-container dark:bg-dark-success-container dark:text-dark-on-success-container">
              جاهز: {preview.validCount}
            </span>
            <span className="rounded-warm bg-light-warning-container px-3 py-1 font-warm-label text-warm-label-sm text-light-on-warning-container dark:bg-dark-warning-container dark:text-dark-on-warning-container">
              مكرر: {preview.duplicateCount}
            </span>
            <span className="rounded-warm bg-light-error-container px-3 py-1 font-warm-label text-warm-label-sm text-light-on-error-container dark:bg-dark-error-container dark:text-dark-on-error-container">
              مرفوض: {preview.errorCount}
            </span>
            {preview.unknownColumns.length > 0 && (
              <span className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                أعمدة غير معروفة (سيتم تجاهلها): {preview.unknownColumns.join('، ')}
              </span>
            )}
          </div>

          {/* A file that is missing required columns is refused as a whole:
              say so, instead of leaving only a red zero-row table. */}
          {preview.missingColumns.length > 0 && (
            <div
              role="alert"
              className="flex items-start gap-gutter-sm rounded-warm-md border border-light-error/40 bg-light-error-container/40 p-gutter-md font-warm-body text-warm-body-sm text-light-on-error-container dark:border-dark-error/40 dark:bg-dark-error-container/40 dark:text-dark-on-error-container"
            >
              <XCircle className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
              <div className="min-w-0">
                <p className="font-warm-label text-warm-label-lg">لم يُقرأ أي صف: أعمدة مطلوبة ناقصة</p>
                <p className="mt-1">
                  الأعمدة الناقصة: <bdi dir="ltr" className="font-warm-mono">{preview.missingColumns.join(', ')}</bdi>
                  {' '}— أضفها إلى الملف بنفس أسماء العناوين ثم أعد المحاولة.
                </p>
              </div>
            </div>
          )}

          {/* Per-row refusals grouped by reason: the table below is capped at 50
              rows and the operator needs to know WHICH reason dominates. */}
          {refusedCount > 0 && (
            <div
              role="alert"
              className="flex items-start gap-gutter-sm rounded-warm-md border border-light-warning/40 bg-light-warning-container/50 p-gutter-md font-warm-body text-warm-body-sm text-light-on-warning-container dark:border-dark-warning/40 dark:bg-dark-warning-container/50 dark:text-dark-on-warning-container"
            >
              <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
              <div className="min-w-0 flex-1">
                <p className="font-warm-label text-warm-label-lg">صفوف لن تُستورد ({refusedCount})</p>
                <ul className="mt-1 list-disc space-y-0.5 ps-5">
                  {rejectionReasons.map(([reason, count]) => (
                    <li key={reason}>
                      {reason}{' '}
                      <span className="whitespace-nowrap font-warm-mono text-warm-mono-sm">— {count} صف</span>
                    </li>
                  ))}
                </ul>
                {preview.validCount === 0 && (
                  <p className="mt-1 font-warm-label">لا يوجد صف قابل للاستيراد — صحّح الأسباب ثم أعد رفع الملف.</p>
                )}
              </div>
            </div>
          )}

          {preview.rows.length > 0 && (
            <div className="overflow-x-auto rounded-warm-lg border border-light-outline-variant dark:border-dark-outline-variant">
              <table className="w-full min-w-[640px] text-sm">
                <thead>
                  <tr className="border-b bg-light-surface-container dark:bg-dark-surface-container-high">
                    <th className="px-3 py-2 text-start font-warm-label text-warm-label-sm">السطر</th>
                    <th className="px-3 py-2 text-start font-warm-label text-warm-label-sm">الكود</th>
                    <th className="px-3 py-2 text-start font-warm-label text-warm-label-sm">الاسم</th>
                    <th className="px-3 py-2 text-start font-warm-label text-warm-label-sm">الحالة</th>
                    <th className="px-3 py-2 text-start font-warm-label text-warm-label-sm">الملاحظة</th>
                  </tr>
                </thead>
                <tbody>
                  {rowsToShow.map((row) => {
                    const style = STATUS_STYLE[row.status]!;
                    return (
                      <tr key={row.line} className="border-b border-light-outline-variant/60 last:border-0 dark:border-dark-outline-variant/60">
                        <td className="px-3 py-2 font-warm-mono text-warm-mono-sm" dir="ltr">{row.line}</td>
                        <td className="px-3 py-2 font-warm-mono text-warm-mono-sm" dir="ltr">{row.raw.code ?? '—'}</td>
                        <td className="px-3 py-2">{row.raw.name ?? '—'}</td>
                        <td className="px-3 py-2">
                          <span className={`inline-flex items-center gap-1 rounded-warm px-2 py-0.5 font-warm-label text-warm-label-sm ${style.chip}`}>
                            <style.Icon className="h-3.5 w-3.5" aria-hidden="true" />
                            {style.label}
                          </span>
                        </td>
                        <td className="px-3 py-2 text-light-on-surface-variant dark:text-dark-on-surface-variant">{row.message ?? '—'}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {preview.rows.length > rowsToShow.length && (
            <p className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              تُعرض أول {rowsToShow.length} من {preview.rows.length} صف.
            </p>
          )}
        </section>
      )}

      {outcome && (
        <section className="rounded-warm-lg border border-light-outline-variant bg-light-surface-container-lowest p-gutter-lg font-warm-body text-warm-body-md dark:border-dark-outline-variant dark:bg-dark-surface-container">
          <p className="font-bold">تم إنشاء {outcome.created} سجل.</p>
          {outcome.failed.length > 0 && (
            <ul className="mt-2 list-disc space-y-1 ps-5 text-light-error dark:text-dark-error">
              {outcome.failed.map((f) => (
                <li key={f.line}>
                  السطر {f.line}: {toUserMessage(f.message, { fallback: 'تعذّر إنشاء السجل لهذا الصف.' })}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </div>
  );
}
