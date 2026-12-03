/**
 * Emergency QR — QR Tab (S9).
 * Displays large QR, public URL with copy, Download PNG (audited), Print card,
 * Rotate QR (with ConfirmDialog), last scanned, and scan count.
 */

import { useState } from "react";
import {
  Check,
  Copy,
  Download,
  Printer,
  QrCode,
  RefreshCw,
} from "lucide-react";
import type { QrStatusResponse } from "../../api/emergency";
import { EmergencyConfirmDialog } from "../../components/emergency/EmergencyConfirmDialog";
import { formatDateTimeInZone } from "../../components/emergency/formatters";

export interface QrTabProps {
  qr: QrStatusResponse | null;
  generating: boolean;
  downloading: boolean;
  rotating: boolean;
  timezone?: string;
  onGenerate: () => void;
  onDownload: () => void;
  onPrintCard: () => void;
  onRotate: () => Promise<void>;
}

export function QrTab({
  qr,
  generating,
  downloading,
  rotating,
  timezone,
  onGenerate,
  onDownload,
  onPrintCard,
  onRotate,
}: QrTabProps) {
  const [confirmRotateOpen, setConfirmRotateOpen] = useState(false);
  const [copied, setCopied] = useState(false);

  const handleCopyUrl = async () => {
    if (!qr?.url) return;
    try {
      await navigator.clipboard.writeText(qr.url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard API unavailable in restricted contexts; ignore silently.
    }
  };

  const handleConfirmRotate = async () => {
    await onRotate();
    setConfirmRotateOpen(false);
  };

  if (!qr) {
    return (
      <section className="rounded-xl border border-border bg-surface p-8 text-center shadow-sm">
        <QrCode className="mx-auto h-12 w-12 text-muted" aria-hidden="true" />
        <h2 className="mt-3 text-base font-semibold text-text">
          Generate your Emergency QR
        </h2>
        <p className="mx-auto mt-1 max-w-md text-sm text-muted">
          Your QR encodes only your public emergency URL. Keep it printed in
          your wallet or saved on your lock screen.
        </p>
        <button
          type="button"
          onClick={onGenerate}
          disabled={generating}
          className="mt-5 inline-flex min-h-[44px] items-center gap-2 rounded-lg bg-primary px-5 py-2.5 text-sm font-semibold text-white hover:bg-primary-dark focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:opacity-50"
        >
          <QrCode className="h-4 w-4" aria-hidden="true" />
          {generating ? "Generating…" : "Generate emergency QR"}
        </button>
      </section>
    );
  }

  return (
    <div className="space-y-5">
      <section className="rounded-xl border border-border bg-surface p-6 shadow-sm">
        <div className="flex flex-col items-center gap-6 sm:flex-row sm:items-start">
          <div className="shrink-0 rounded-xl border border-border bg-white p-4">
            <img
              src={`data:image/png;base64,${qr.qr_png_base64}`}
              alt="Personal PRANA Emergency QR code"
              className="h-52 w-52 object-contain"
            />
          </div>

          <div className="w-full min-w-0 flex-1 space-y-4">
            <div>
              <h2 className="text-base font-semibold text-text">
                Emergency QR Code
              </h2>
              <p className="mt-0.5 text-xs text-muted">
                Anyone who scans this code can view your emergency profile
                without logging in.
              </p>
            </div>

            <div>
              <div className="text-xs font-medium text-muted">Public URL</div>
              <div className="mt-1 flex items-center gap-2">
                <code className="min-w-0 flex-1 truncate rounded-lg border border-border bg-bg px-3 py-2 text-xs text-text">
                  {qr.url}
                </code>
                <button
                  type="button"
                  onClick={() => void handleCopyUrl()}
                  className="inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-lg border border-border bg-surface px-3 py-2 text-xs font-semibold text-text hover:bg-bg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                >
                  {copied ? (
                    <>
                      <Check
                        className="h-3.5 w-3.5 text-success"
                        aria-hidden="true"
                      />
                      Copied
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                      Copy
                    </>
                  )}
                </button>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3 rounded-lg border border-border bg-bg p-3 text-xs">
              <div>
                <div className="text-muted">Total scans</div>
                <div className="mt-0.5 text-sm font-semibold text-text">
                  {qr.scan_count}
                </div>
              </div>
              <div>
                <div className="text-muted">Last scanned</div>
                <div className="mt-0.5 text-sm font-medium text-text">
                  {qr.last_scanned_at
                    ? formatDateTimeInZone(qr.last_scanned_at, timezone)
                    : "Never"}
                </div>
              </div>
            </div>

            <div className="flex flex-wrap gap-2.5">
              <button
                type="button"
                onClick={onDownload}
                disabled={downloading}
                className="inline-flex min-h-[44px] items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-white hover:bg-primary-dark focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:opacity-50"
              >
                <Download className="h-4 w-4" aria-hidden="true" />
                {downloading ? "Downloading…" : "Download PNG"}
              </button>
              <button
                type="button"
                onClick={onPrintCard}
                className="inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-border bg-surface px-4 py-2 text-sm font-semibold text-text hover:bg-bg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
              >
                <Printer className="h-4 w-4" aria-hidden="true" />
                Print card
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* Danger zone: Rotate QR */}
      <section className="rounded-xl border border-danger/30 bg-danger-soft/50 p-5">
        <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
          <div>
            <h3 className="text-sm font-semibold text-danger">
              Rotate Emergency QR
            </h3>
            <p className="mt-0.5 text-xs text-text">
              If a printed card is lost or you want a fresh link, rotate your QR.
              The old QR will stop working immediately.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setConfirmRotateOpen(true)}
            disabled={rotating}
            className="inline-flex min-h-[44px] shrink-0 items-center gap-2 rounded-lg bg-danger px-4 py-2 text-sm font-semibold text-white hover:bg-danger/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:opacity-50"
          >
            <RefreshCw
              className={`h-4 w-4 ${rotating ? "animate-spin" : ""}`}
              aria-hidden="true"
            />
            Rotate QR
          </button>
        </div>
      </section>

      <EmergencyConfirmDialog
        open={confirmRotateOpen}
        title="Rotate Emergency QR?"
        description="The old QR will stop working immediately. Any printed cards or lock-screen copies using the previous code will show 'This link is no longer valid'."
        confirmLabel="Rotate QR now"
        busy={rotating}
        onCancel={() => setConfirmRotateOpen(false)}
        onConfirm={() => void handleConfirmRotate()}
      />
    </div>
  );
}
