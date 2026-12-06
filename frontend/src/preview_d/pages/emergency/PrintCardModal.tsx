/**
 * Printable wallet-size front/back Emergency QR card modal (S9 Print card).
 */

import { useEffect } from "react";
import { Printer, ShieldPlus, X } from "lucide-react";
import type { EmergencyProfilePayload, QrStatusResponse } from "../../api/emergency";

export interface PrintCardModalProps {
  open: boolean;
  qr: QrStatusResponse | null;
  profile: EmergencyProfilePayload | null;
  onClose: () => void;
}

export function PrintCardModal({
  open,
  qr,
  profile,
  onClose,
}: PrintCardModalProps) {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  if (!open || !qr) return null;

  const bloodGroup =
    profile?.blood_group && profile.blood_group !== "unknown"
      ? profile.blood_group
      : "Not set";

  const headlineLabel = profile?.headline_condition_key
    ? profile.conditions.find(
        (c) => c.guidance_key === profile.headline_condition_key,
      )?.label ?? profile.headline_condition_key
    : profile?.conditions[0]?.label ?? "None listed";

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-text/60 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="print-card-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-2xl rounded-xl border border-border bg-surface p-6 shadow-2xl">
        <div className="flex items-center justify-between border-b border-border pb-3 print:hidden">
          <h2 id="print-card-title" className="text-base font-semibold text-text">
            Wallet Emergency Card Preview
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close print card preview"
            className="inline-flex h-11 w-11 items-center justify-center rounded-lg text-muted hover:bg-bg hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        <p className="mt-3 text-xs text-muted print:hidden">
          Print this page and fold along the center line to keep a wallet-sized
          emergency card with your scannable QR code.
        </p>

        <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
          {/* Card Front */}
          <div className="flex flex-col justify-between rounded-xl border-2 border-navy bg-white p-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5 text-navy">
                <ShieldPlus className="h-5 w-5 text-danger" aria-hidden="true" />
                <span className="text-sm font-bold tracking-wide">
                  PRANA EMERGENCY ID
                </span>
              </div>
              <span className="rounded bg-danger-soft px-2 py-0.5 text-[11px] font-bold text-danger">
                SCAN FOR HELP
              </span>
            </div>

            <div className="my-3 flex items-center gap-3">
              <img
                src={`data:image/png;base64,${qr.qr_png_base64}`}
                alt="Wallet emergency QR code"
                className="h-24 w-24 shrink-0 border border-border p-1"
              />
              <div className="min-w-0 space-y-1 text-xs text-text">
                <div>
                  <span className="text-muted">Blood group:</span>{" "}
                  <span className="font-bold">{bloodGroup}</span>
                </div>
                <div className="truncate">
                  <span className="text-muted">Key condition:</span>{" "}
                  <span className="font-semibold">{headlineLabel}</span>
                </div>
                <div className="text-[11px] text-muted">
                  Scan QR for first-aid steps, medicines &amp; family contacts.
                </div>
              </div>
            </div>

            <div className="border-t border-border pt-2 text-[10px] text-muted">
              Emergency numbers: Ambulance 108 · National Emergency 112
            </div>
          </div>

          {/* Card Back */}
          <div className="flex flex-col justify-between rounded-xl border-2 border-dashed border-border bg-bg p-4">
            <div>
              <div className="text-xs font-bold uppercase tracking-wide text-navy">
                For First Responders
              </div>
              <ol className="mt-2 list-decimal space-y-1 pl-4 text-xs text-text">
                <li>Scan the QR on the front with any phone camera.</li>
                <li>Opening the link alerts the patient&apos;s family.</li>
                <li>
                  Follow the <strong>Help now</strong> Do/Don&apos;t steps and
                  call <strong>108</strong> if needed.
                </li>
              </ol>
            </div>
            <div className="mt-3 rounded-lg bg-surface p-2 text-[10px] text-muted">
              <div className="font-semibold text-text">Direct Emergency URL</div>
              <div className="mt-0.5 break-all">{qr.url}</div>
            </div>
          </div>
        </div>

        <div className="mt-5 flex justify-end gap-3 print:hidden">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] rounded-lg border border-border bg-surface px-4 py-2 text-sm font-medium text-text hover:bg-bg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          >
            Close
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex min-h-[44px] items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-white hover:bg-primary-dark focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          >
            <Printer className="h-4 w-4" aria-hidden="true" />
            Print wallet card
          </button>
        </div>
      </div>
    </div>
  );
}
