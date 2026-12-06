import { useRef } from 'react';
import { QRCodeCanvas, QRCodeSVG } from 'qrcode.react';
import { Download, Printer, ShieldAlert, ExternalLink } from 'lucide-react';
import { Button, Card } from '../ui';
import { formatDateTime } from '../../lib/format';
import { Link } from 'react-router-dom';

export function QRCard({
  url,
  qrPngBase64,
  active,
  lastScannedAt,
  scanCount,
  patientLabel,
  bloodGroup,
  compact = false,
  onDownload,
  onPrintCard,
}: {
  url: string | null;
  qrPngBase64?: string | null;
  active: boolean;
  lastScannedAt: string | null;
  scanCount: number;
  patientLabel: string;
  bloodGroup: string;
  compact?: boolean;
  onDownload?: () => void;
  onPrintCard?: () => void;
}) {
  const canvasWrapRef = useRef<HTMLDivElement | null>(null);

  const handleDownloadPng = () => {
    if (qrPngBase64) {
      const a = document.createElement('a');
      a.href = `data:image/png;base64,${qrPngBase64}`;
      a.download = 'prana-emergency-qr.png';
      a.click();
      onDownload?.();
      return;
    }
    const canvas = canvasWrapRef.current?.querySelector('canvas');
    if (!canvas) return;
    const pngUrl = canvas.toDataURL('image/png');
    const a = document.createElement('a');
    a.href = pngUrl;
    a.download = 'prana-emergency-qr.png';
    a.click();
    onDownload?.();
  };

  const relativePath = url ? url.replace(/^https?:\/\/[^/]+/, '') : '';

  return (
    <Card className="p-5 space-y-4 print-card">
      <div className="flex items-center justify-between">
        <div>
          <h3 className="text-[16px] font-semibold text-text">Emergency QR Card</h3>
          <p className="text-[12px] text-muted">Encodes a random token URL only — no medical data inside QR.</p>
        </div>
        <span
          className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[12px] font-medium ${
            active ? 'bg-success-soft text-success' : 'bg-slate-100 text-muted'
          }`}
        >
          {active ? 'Active' : 'Not created'}
        </span>
      </div>

      {active && url ? (
        <>
          <div className="flex flex-col items-center justify-center rounded-xl bg-slate-50 border border-border p-5">
            {qrPngBase64 ? (
              <img
                src={`data:image/png;base64,${qrPngBase64}`}
                alt="Personal PRANA Emergency QR code"
                style={{ width: compact ? 168 : 200, height: compact ? 168 : 200 }}
                className="rounded bg-white p-2 object-contain"
              />
            ) : (
              <>
                <QRCodeSVG
                  value={url}
                  size={compact ? 168 : 200}
                  bgColor="#FFFFFF"
                  fgColor="#0F172A"
                  level="M"
                  includeMargin
                />
                <div ref={canvasWrapRef} className="hidden" aria-hidden="true">
                  <QRCodeCanvas value={url} size={512} level="M" includeMargin />
                </div>
              </>
            )}
            <div className="mt-3 text-center">
              <p className="text-[14px] font-semibold text-text">{patientLabel}</p>
              <p className="text-[12px] text-danger font-medium flex items-center justify-center gap-1">
                <ShieldAlert className="w-3.5 h-3.5" /> Blood group: {bloodGroup || 'Not set'} · Scan for emergency
              </p>
            </div>
          </div>

          <div className="text-[12px] text-muted space-y-1">
            <div className="flex justify-between">
              <span>Scans</span>
              <span className="font-medium text-text">{scanCount}</span>
            </div>
            <div className="flex justify-between">
              <span>Last scanned</span>
              <span className="font-medium text-text">{formatDateTime(lastScannedAt)}</span>
            </div>
          </div>

          <div className="flex flex-wrap gap-2 no-print">
            <Button size="sm" variant="secondary" onClick={handleDownloadPng} className="flex-1">
              <Download className="w-4 h-4" /> Download PNG
            </Button>
            <Button
              size="sm"
              variant="secondary"
              onClick={() => (onPrintCard ? onPrintCard() : window.print())}
              className="flex-1"
            >
              <Printer className="w-4 h-4" /> Print card
            </Button>
          </div>
          {relativePath && (
            <Link
              to={`${relativePath}?from=emergency`}
              className="no-print flex items-center justify-center gap-1.5 text-[13px] font-medium text-primary hover:text-primary-dark py-1"
            >
              <ExternalLink className="w-3.5 h-3.5" /> Open live responder page
            </Link>
          )}
        </>
      ) : (
        <div className="rounded-xl border border-dashed border-border p-6 text-center text-[13px] text-muted">
          Generate your emergency QR from the QR tab to download or print your card.
        </div>
      )}
    </Card>
  );
}
