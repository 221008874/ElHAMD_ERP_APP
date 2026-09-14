import { useState } from 'react';

interface ScanButtonProps {
  onScan: (value: string) => void;
  label?: string;
}

/**
 * Optional barcode/QR scan button. Manual entry always remains available.
 * Uses BarcodeDetector + camera when supported, otherwise falls back to a
 * manual prompt so the flow never forces scanning.
 */
export function ScanButton({ onScan, label = 'Scan' }: ScanButtonProps) {
  const [scanning, setScanning] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleScan = async () => {
    setError(null);
    try {
      const BD = (window as unknown as { BarcodeDetector?: new () => { detect: (img: unknown) => Promise<Array<{ rawValue?: string }>> } }).BarcodeDetector;
      const media = navigator.mediaDevices;
      if (BD && media?.getUserMedia) {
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
        setError('No code detected — enter manually.');
        return;
      }
    } catch {
      setScanning(false);
    }
    const manual = window.prompt('Enter scanned value (manual entry remains available):', '');
    if (manual && manual.trim()) onScan(manual.trim());
  };

  return (
    <span className="inline-flex flex-col gap-1">
      <button
        type="button"
        onClick={handleScan}
        disabled={scanning}
        className="rounded-md border px-3 py-1.5 text-sm hover:bg-accent disabled:opacity-50"
      >
        {scanning ? 'Scanning…' : label}
      </button>
      {error && <span className="text-xs text-muted-foreground">{error}</span>}
    </span>
  );
}
