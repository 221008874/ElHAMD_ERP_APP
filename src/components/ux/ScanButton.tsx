import { useState } from 'react';

interface ScanButtonProps {
  onScan: (value: string) => void;
  label?: string;
}

/**
 * Optional barcode/QR scan button. Manual entry always remains available.
 * Uses BarcodeDetector + camera when supported, otherwise falls back to a
 * manual prompt so the flow never forces scanning.
 *
 * Three failure modes are reported distinctly, because they need different
 * fixes and collapsing them into one "no code detected" line left a clerk
 * re-scanning forever:
 *   - unsupported  → the browser has no BarcodeDetector / no camera API
 *   - denied      → the user (or policy) blocked camera access
 *   - no match    → scanning ran, but nothing was read before the deadline
 */
export function ScanButton({ onScan, label = 'مسح' }: ScanButtonProps) {
  const [scanning, setScanning] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleScan = async () => {
    setError(null);
    const BD = (window as unknown as { BarcodeDetector?: new () => { detect: (img: unknown) => Promise<Array<{ rawValue?: string }>> } }).BarcodeDetector;
    const media = navigator.mediaDevices;
    if (BD && media?.getUserMedia) {
      try {
        setScanning(true);
        const stream = await media.getUserMedia({ video: { facingMode: 'environment' } });
        const video = document.createElement('video');
        video.srcObject = stream;
        await video.play();
        const detector = new BD();
        const deadline = Date.now() + 15000;
        let found: string | null = null;
        const canvas = document.createElement('canvas');
        while (Date.now() < deadline && !found) {
          await new Promise((r) => setTimeout(r, 400));
          if (video.readyState < 2) continue;
          canvas.width = video.videoWidth;
          canvas.height = video.videoHeight;
          const ctx = canvas.getContext('2d');
          if (!ctx) break;
          ctx.drawImage(video, 0, 0);
          try {
            const codes = await detector.detect(canvas);
            if (codes.length > 0 && codes[0]?.rawValue) {
              found = codes[0].rawValue as string;
              break;
            }
          } catch {
            break;
          }
        }
        stream.getTracks().forEach((t) => t.stop());
        setScanning(false);
        if (found) {
          onScan(found);
          return;
        }
        setError('لم يتم التقاط أي رمز. أدخل القيمة يدوياً.');
        return;
      } catch (err) {
        setScanning(false);
        const name = (err as { name?: string } | null)?.name;
        if (name === 'NotAllowedError' || name === 'PermissionDeniedError' || name === 'PermissionDismissedError') {
          setError('تم رفض إذن الكاميرا. اسمح بالوصول إلى الكاميرا من إعدادات المتصفح، أو أدخل القيمة يدوياً.');
        } else {
          setError('تعذّر تشغيل الماسح الضوئي. تأكد من سلامة الكاميرا، أو أدخل القيمة يدوياً.');
        }
      }
    } else {
      setError('المسح الضوئي غير مدعوم في هذا المتصفح. أدخل القيمة يدوياً.');
    }
    const manual = window.prompt('أدخل القيمة الممسوحة (الإدخال اليدوي متاح دائماً):', '');
    if (manual && manual.trim()) onScan(manual.trim());
  };

  return (
    <span className="inline-flex flex-col gap-1">
      <button
        type="button"
        onClick={handleScan}
        disabled={scanning}
        className="rounded-warm border px-3 py-1.5 text-sm hover:bg-light-surface-container dark:hover:bg-dark-surface-container-high disabled:opacity-50"
      >
        {scanning ? 'جارٍ المسح…' : label}
      </button>
      {error && <span className="text-xs text-light-on-surface-variant dark:text-dark-on-surface-variant">{error}</span>}
    </span>
  );
}
