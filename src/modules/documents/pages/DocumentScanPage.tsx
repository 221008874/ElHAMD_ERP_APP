import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import jsQR from 'jsqr';
import { isPhoneDevice } from '../../../lib/device';
import { parseVerificationPayload } from '../../../lib/document/verificationLink';

/**
 * Phone-only camera scanner for printed documents.
 *
 * The QR is a verification link, so a native camera app can open the verify
 * page directly. This page exists for the in-app path (and for readers that
 * show the QR as plain text): it decodes frames with jsQR, parses whatever the
 * code contains into `{ exportId?, sha256 }`, and hands the result to the same
 * verification page. Camera access needs a secure context and a user gesture,
 * which is why scanning starts from a button and never on mount.
 */

const CARD = 'rounded-warm-lg border border-light-outline-variant bg-light-surface-container-lowest p-4 dark:border-dark-outline-variant dark:bg-dark-surface-container';

function describeCameraError(error: unknown): string {
  const name = (error as { name?: string } | null)?.name ?? '';
  switch (name) {
    case 'NotAllowedError':
    case 'SecurityError':
      return 'لم يُسمح باستخدام الكاميرا. امنح الإذن من إعدادات المتصفح ثم أعد المحاولة.';
    case 'NotFoundError':
    case 'OverconstrainedError':
      return 'لا توجد كاميرا مناسبة على هذا الجهاز.';
    case 'NotReadableError':
      return 'الكاميرا مستخدمة من تطبيق آخر. أغلق التطبيق الآخر ثم أعد المحاولة.';
    default:
      return 'تعذّر تشغيل الكاميرا على هذا المتصفح. يمكنك التحقق يدويًا من صفحة التحقق.';
  }
}

function Scanner() {
  const navigate = useNavigate();
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const [status, setStatus] = useState<'idle' | 'starting' | 'scanning' | 'error'>('idle');
  const [message, setMessage] = useState('');
  const [unknownCode, setUnknownCode] = useState('');

  const stop = useCallback(() => {
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
  }, []);

  // Never leave the camera light on after navigating away.
  useEffect(() => stop, [stop]);

  const handleCode = useCallback((raw: string) => {
    const payload = parseVerificationPayload(raw);
    if (!payload) {
      setUnknownCode(raw.slice(0, 120));
      return;
    }
    stop();
    const params = new URLSearchParams();
    if (payload.exportId) params.set('export', payload.exportId);
    params.set('hash', payload.sha256);
    navigate(`/verify?${params.toString()}`);
  }, [navigate, stop]);

  const handleCodeRef = useRef<(raw: string) => void>(() => {});
  useEffect(() => {
    handleCodeRef.current = handleCode;
  }, [handleCode]);

  // The decode loop lives in an effect, not in a self-scheduling callback:
  // a rAF loop is an effect on an external system (the camera) and the effect
  // owns its cleanup. ~7 decodes/s is plenty for a static printed sheet and a
  // 640px frame still resolves a dense QR -- decoding every 60fps frame at full
  // camera resolution pins a phone CPU.
  useEffect(() => {
    if (status !== 'scanning') return;
    let raf = 0;
    let lastDecode = 0;
    let cancelled = false;

    const tick = () => {
      if (cancelled) return;
      const video = videoRef.current;
      const canvas = canvasRef.current;
      const now = performance.now();
      if (video && canvas && now - lastDecode >= 150 && video.readyState >= 2 && video.videoWidth > 0) {
        lastDecode = now;
        const scale = Math.min(1, 640 / video.videoWidth);
        const width = Math.round(video.videoWidth * scale);
        const height = Math.round(video.videoHeight * scale);
        canvas.width = width;
        canvas.height = height;
        const context = canvas.getContext('2d', { willReadFrequently: true });
        if (context) {
          context.drawImage(video, 0, 0, width, height);
          const image = context.getImageData(0, 0, width, height);
          const code = jsQR(image.data, width, height, { inversionAttempts: 'dontInvert' });
          if (code?.data) handleCodeRef.current(code.data);
        }
      }
      raf = requestAnimationFrame(tick);
    };

    raf = requestAnimationFrame(tick);
    return () => {
      cancelled = true;
      cancelAnimationFrame(raf);
    };
  }, [status]);

  const start = async () => {
    setStatus('starting');
    setMessage('');
    setUnknownCode('');
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error('unsupported');
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' } },
        audio: false,
      });
      streamRef.current = stream;
      const video = videoRef.current;
      if (!video) throw new Error('unsupported');
      video.srcObject = stream;
      await video.play();
      setStatus('scanning');
    } catch (error) {
      stop();
      setStatus('error');
      setMessage(describeCameraError(error));
    }
  };

  const halt = () => {
    stop();
    setStatus('idle');
  };

  return (
    <div className="space-y-4">
      <div className={`${CARD} space-y-3`}>
        <div className="relative overflow-hidden rounded-warm-lg bg-black" style={{ aspectRatio: '3 / 4' }}>
          <video ref={videoRef} playsInline muted aria-label="معاينة الكاميرا" className="h-full w-full object-cover" />
          {/* Aiming frame: the QR must sit inside it to decode reliably. */}
          <div aria-hidden="true" className="pointer-events-none absolute inset-0 flex items-center justify-center">
            <div className="h-[62%] w-[78%] rounded-warm border-2 border-white/70 shadow-[0_0_0_9999px_rgba(0,0,0,0.25)]" />
          </div>
          <canvas ref={canvasRef} className="hidden" />
        </div>

        {status === 'scanning' ? (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p role="status" className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              وجّه الكاميرا نحو رمز QR المطبوع على المستند…
            </p>
            <button
              type="button"
              onClick={halt}
              className="min-h-[44px] rounded-warm border border-light-outline-variant px-4 font-warm-label text-warm-label-md hover:bg-light-surface-container dark:border-dark-outline-variant dark:hover:bg-dark-surface-container-high"
            >
              إيقاف الكاميرا
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => void start()}
            disabled={status === 'starting'}
            className="min-h-[48px] w-full rounded-warm bg-light-primary px-4 font-warm-label text-warm-label-lg text-light-on-primary transition-colors hover:bg-light-primary-container disabled:opacity-50 dark:bg-dark-primary dark:text-dark-on-primary dark:hover:bg-dark-primary-container"
          >
            {status === 'starting' ? 'جارٍ تشغيل الكاميرا…' : 'تشغيل الكاميرا والمسح'}
          </button>
        )}

        {message && (
          <p role="alert" className="rounded-warm border border-light-error/40 bg-light-error-container p-3 font-warm-body text-warm-body-sm text-light-on-error-container dark:border-dark-error/40 dark:bg-dark-error-container dark:text-dark-on-error-container">
            {message}
          </p>
        )}
        {unknownCode && (
          <p role="alert" className="rounded-warm border border-light-warning/40 bg-light-warning-container p-3 font-warm-body text-warm-body-sm text-light-on-warning-container dark:border-dark-warning/40 dark:bg-dark-warning-container dark:text-dark-on-warning-container">
            رمز غير معروف — لا يحتوي على بصمة مستند صالحة: <bdi dir="ltr" className="font-mono break-all">{unknownCode}</bdi>
          </p>
        )}
      </div>

      <p className="text-center font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
        تعمل الكاميرا على الأجهزة التي تسمح للمتصفح بالوصول إليها عبر اتصال آمن.{' '}
        <Link to="/verify" className="text-light-primary underline dark:text-dark-primary">
          التحقق يدويًا بدلًا من ذلك
        </Link>
      </p>
    </div>
  );
}

export default function DocumentScanPage() {
  const phone = isPhoneDevice();

  return (
    <div className="stitch-warm flex min-h-[100dvh] flex-col bg-light-surface font-warm-body text-light-on-surface dark:bg-dark-surface dark:text-dark-on-surface">
      <header className="border-b border-light-outline-variant bg-light-surface-container-low px-4 py-4 dark:border-dark-outline-variant dark:bg-dark-surface-container-low">
        <div className="mx-auto flex w-full max-w-2xl items-center gap-3">
          <div aria-hidden="true" className="flex h-10 w-10 items-center justify-center rounded-warm bg-light-primary font-warm-headline text-warm-title-md text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary">
            ح
          </div>
          <div className="min-w-0">
            <h1 className="font-warm-headline text-warm-title-lg">مسح مستند</h1>
            <p className="font-warm-body text-warm-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              امسح رمز QR المطبوع على المستند بكاميرا الهاتف.
            </p>
          </div>
        </div>
      </header>

      <main className="mx-auto w-full max-w-2xl flex-1 px-4 py-6">
        {phone ? (
          <Scanner />
        ) : (
          <div className={`${CARD} space-y-3 text-center`}>
            <p className="font-warm-headline text-warm-title-md">هذه الصفحة تعمل على الهاتف فقط</p>
            <p className="font-warm-body text-warm-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
              المسح يحتاج كاميرا خلفية على هاتف. على هذا الجهاز يمكنك التحقق من المستند بلصق رمز QR أو البصمة.
            </p>
            <Link
              to="/verify"
              className="inline-flex min-h-[44px] items-center justify-center rounded-warm bg-light-primary px-4 font-warm-label text-warm-label-lg text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary"
            >
              التحقق من مستند يدويًا
            </Link>
          </div>
        )}
      </main>
    </div>
  );
}
