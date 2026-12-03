/**
 * Persistent right-column QR summary card shown across all tabs in S9 Emergency QR.
 */

import { Download, Printer, QrCode, ShieldCheck } from "lucide-react";
import type { QrStatusResponse } from "../../api/emergency";
import { formatDateTimeInZone } from "./formatters";

export interface EmergencyQrCardProps {
  qr: QrStatusResponse | null;
  loading: boolean;
  generating: boolean;
  downloading: boolean;
  timezone?: string;
  onGenerate: () => void;
  onDownload: () => void;
  onPrintCard: () => void;
}

export function EmergencyQrCard({
  qr,
  loading,
  generating,
  downloading,
  timezone,
  onGenerate,
  onDownload,
  onPrintCard,
}: EmergencyQrCardProps) {
  if (loading) {
    return (
      <div className="animate-pulse rounded-xl border border-border bg-surface p-5 shadow-sm">
        <div className="h-5 w-32 rounded bg-border" />
        <div className="mx-auto mt-4 h-44 w-44 rounded-lg bg-border" />
        <div className="mt-4 h-10 w-full rounded-lg bg-border" />
      </div>
    );
  }

  return (
    <aside className="rounded-xl border border-border bg-surface p-5 shadow-sm">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-base font-semibold text-text">Your Emergency QR</h2>
        {qr?.active && (
          <span className="inline-flex items-center gap-1 rounded-full bg-success-soft px-2.5 py-0.5 text-xs font-semibold text-success">
            <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
            Active
          </span>
        )}
      </div>

      {!qr ? (
        <div className="mt-4 rounded-xl border border-dashed border-border bg-bg p-5 text-center">
          <QrCode
            className="mx-auto h-10 w-10 text-muted"
            aria-hidden="true"
          />
          <p className="mt-2 text-sm font-medium text-text">
            No emergency QR generated yet
          </p>
          <p className="mt-1 text-xs text-muted">
            Generate a QR code so responders can view your emergency details
            without logging in.
          </p>
          <button
            type="button"
            onClick={onGenerate}
            disabled={generating}
            className="mt-4 min-h-[44px] w-full rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-white hover:bg-primary-dark focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:opacity-50"
          >
            {generating ? "Generating…" : "Generate QR"}
          </button>
        </div>
      ) : (
        <div className="mt-4 space-y-4">
          <div className="flex justify-center rounded-xl border border-border bg-white p-4">
            <img
              src={`data:image/png;base64,${qr.qr_png_base64}`}
              alt="Your personal PRANA emergency QR code"
              className="h-44 w-44 object-contain"
            />
          </div>

          <div className="space-y-1 text-xs text-muted">
            <div className="flex justify-between">
              <span>Scans</span>
              <span className="font-semibold text-text">{qr.scan_count}</span>
            </div>
            <div className="flex justify-between gap-2">
              <span>Last scanned</span>
              <span className="font-medium text-text">
                {qr.last_scanned_at
                  ? formatDateTimeInZone(qr.last_scanned_at, timezone)
                  : "Never"}
              </span>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-1">
            <button
              type="button"
              onClick={onDownload}
              disabled={downloading}
              className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-white hover:bg-primary-dark focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:opacity-50"
            >
              <Download className="h-4 w-4" aria-hidden="true" />
              {downloading ? "Downloading…" : "Download PNG"}
            </button>
            <button
              type="button"
              onClick={onPrintCard}
              className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-lg border border-border bg-surface px-4 py-2 text-sm font-semibold text-text hover:bg-bg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            >
              <Printer className="h-4 w-4" aria-hidden="true" />
              Print card
            </button>
          </div>
        </div>
      )}
    </aside>
  );
}
