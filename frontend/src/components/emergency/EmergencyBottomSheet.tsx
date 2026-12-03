/**
 * "Emergency profile opened" bottom sheet for S12 Public Emergency Page.
 * Matches Popup alert sent.png, Popup already alerted.png, Popup alert failed.png
 * plus v4 states A0 (sending), E (no_contacts), and disabled/partial.
 */

import { useEffect } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Info,
  Loader2,
  Phone,
  RefreshCw,
} from "lucide-react";
import type {
  PublicEmergencyContact,
  ScanAlertResponse,
} from "../../api/emergency";
import {
  formatTimeInZone,
  isCooldownAlertStatus,
  sanitizeTelHref,
} from "./formatters";

export type BottomSheetAlertState =
  | { kind: "sending" }
  | { kind: "result"; data: ScanAlertResponse }
  | { kind: "error"; message: string };

export interface EmergencyBottomSheetProps {
  open: boolean;
  alertState: BottomSheetAlertState;
  contacts: PublicEmergencyContact[];
  ambulanceNumber: string;
  generalNumber: string;
  retrying?: boolean;
  retryError?: string | null;
  timezone?: string;
  onRetryAlert?: () => void;
  onDismiss: () => void;
}

export function EmergencyBottomSheet({
  open,
  alertState,
  contacts,
  ambulanceNumber,
  generalNumber,
  retrying = false,
  retryError = null,
  timezone,
  onRetryAlert,
  onDismiss,
}: EmergencyBottomSheetProps) {
  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        onDismiss();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open, onDismiss]);

  if (!open) return null;

  const contact1 = contacts[0];
  const contact2 = contacts[1];
  const contact1Tel = sanitizeTelHref(contact1?.phone);
  const contact2Tel = sanitizeTelHref(contact2?.phone);

  const status =
    alertState.kind === "result" ? alertState.data.status : alertState.kind;
  const notifiedTime =
    alertState.kind === "result"
      ? formatTimeInZone(alertState.data.notified_at, timezone)
      : "";
  const contactCount =
    alertState.kind === "result" ? alertState.data.contact_count : contacts.length;

  const isFailed = status === "failed" || status === "error";
  const isCooldown = isCooldownAlertStatus(status);
  const isNoContacts = status === "no_contacts";
  const isDisabled = status === "disabled";
  const isSent = status === "sent" || status === "partial";
  const isSending = status === "sending";

  return (
    <div
      className="fixed inset-0 z-40 flex items-end justify-center bg-text/50"
      role="dialog"
      aria-modal="true"
      aria-labelledby="emergency-sheet-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onDismiss();
      }}
    >
      <div className="w-full max-w-[480px] rounded-t-2xl bg-surface px-5 pb-6 pt-3 shadow-2xl">
        {/* Drag handle */}
        <div className="mb-3 flex justify-center">
          <span
            className="h-1.5 w-10 rounded-full bg-border"
            aria-hidden="true"
          />
        </div>

        <h2
          id="emergency-sheet-title"
          className="text-xl font-bold text-navy"
        >
          Emergency profile opened
        </h2>

        {/* Status banner */}
        {isSending && (
          <div className="mt-3 flex items-center gap-3 rounded-xl bg-primary-soft px-4 py-3 text-sm font-medium text-primary-dark">
            <Loader2 className="h-5 w-5 shrink-0 animate-spin" aria-hidden="true" />
            <span>Alerting family…</span>
          </div>
        )}

        {isSent && (
          <div className="mt-3 space-y-2.5">
            <div className="flex items-start gap-3 rounded-xl bg-success-soft px-4 py-3 text-sm font-semibold text-success">
              <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
              <span>
                {status === "partial"
                  ? `Alert sent to ${contactCount} family contact${contactCount === 1 ? "" : "s"}${notifiedTime ? ` at ${notifiedTime}` : ""} (some channels failed)`
                  : `Alert sent to ${contactCount} family contact${contactCount === 1 ? "" : "s"}${notifiedTime ? ` at ${notifiedTime}` : ""}`}
              </span>
            </div>
            <p className="text-sm leading-relaxed text-text">
              Their family knows their QR was scanned. Call them, or call{" "}
              {ambulanceNumber} if they need help now.
            </p>
          </div>
        )}

        {isCooldown && (
          <div className="mt-3 space-y-2.5">
            <div className="flex items-start gap-3 rounded-xl bg-primary-soft px-4 py-3 text-sm font-semibold text-navy">
              <Info className="mt-0.5 h-5 w-5 shrink-0 text-primary" aria-hidden="true" />
              <span>
                {notifiedTime
                  ? `Family was already alerted at ${notifiedTime}`
                  : "Family was notified a few minutes ago."}
              </span>
            </div>
            <p className="text-sm leading-relaxed text-text">
              Alerts go out once every 10 minutes so their family is not
              flooded. Call them, or call {ambulanceNumber} if they need help
              now.
            </p>
          </div>
        )}

        {isFailed && (
          <div className="mt-3 flex items-start gap-3 rounded-xl bg-warning-soft px-4 py-3 text-sm font-semibold text-warning">
            <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
            <span>
              We could not alert their family. Please call them directly.
            </span>
          </div>
        )}

        {isNoContacts && (
          <div className="mt-3 flex items-start gap-3 rounded-xl bg-warning-soft px-4 py-3 text-sm font-semibold text-warning">
            <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
            <span>
              No family contacts are set up. Call {ambulanceNumber} or{" "}
              {generalNumber}.
            </span>
          </div>
        )}

        {isDisabled && (
          <div className="mt-3 flex items-start gap-3 rounded-xl bg-bg px-4 py-3 text-sm font-medium text-muted">
            <Info className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
            <span>
              Scan alerts are turned off by the patient. Call them or{" "}
              {ambulanceNumber} if they need help now.
            </span>
          </div>
        )}

        {/* Primary call action */}
        <div className="mt-4 space-y-2.5">
          <a
            href={`tel:${ambulanceNumber}`}
            className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-lg bg-danger px-4 py-3 text-base font-semibold text-white hover:bg-danger/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          >
            <Phone className="h-4 w-4" aria-hidden="true" />
            Call {ambulanceNumber} ambulance
          </a>

          {/* Contacts layout: stacked navy buttons on failure (matches Popup alert failed.png), 2-col outlined on sent/cooldown */}
          {isFailed ? (
            <div className="space-y-2.5">
              {contacts.map((contact, index) => {
                const href = sanitizeTelHref(contact.phone);
                if (!href) return null;
                return (
                  <a
                    key={`${contact.name}-${index}`}
                    href={href}
                    className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-lg bg-navy px-4 py-3 text-sm font-semibold text-white hover:bg-navy/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                  >
                    <Phone className="h-4 w-4" aria-hidden="true" />
                    Call {contact.name} ({contact.relation})
                  </a>
                );
              })}
            </div>
          ) : isNoContacts ? (
            <a
              href={`tel:${generalNumber}`}
              className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-lg bg-navy px-4 py-3 text-sm font-semibold text-white hover:bg-navy/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            >
              <Phone className="h-4 w-4" aria-hidden="true" />
              Call {generalNumber}
            </a>
          ) : (
            (contact1Tel || contact2Tel) && (
              <div
                className={`grid gap-2.5 ${
                  contact1Tel && contact2Tel ? "grid-cols-2" : "grid-cols-1"
                }`}
              >
                {contact1 && contact1Tel && (
                  <a
                    href={contact1Tel}
                    className="flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg border border-navy px-3 py-2.5 text-sm font-semibold text-navy hover:bg-primary-soft focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                  >
                    <Phone className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span className="truncate">Call {contact1.name}</span>
                  </a>
                )}
                {contact2 && contact2Tel && (
                  <a
                    href={contact2Tel}
                    className="flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg border border-navy px-3 py-2.5 text-sm font-semibold text-navy hover:bg-primary-soft focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                  >
                    <Phone className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span className="truncate">Call {contact2.name}</span>
                  </a>
                )}
              </div>
            )
          )}

          {isFailed && onRetryAlert && (
            <div className="pt-1 text-center">
              <button
                type="button"
                onClick={onRetryAlert}
                disabled={retrying}
                className="inline-flex min-h-[44px] items-center justify-center gap-1.5 text-sm font-semibold text-navy underline underline-offset-4 hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:opacity-50"
              >
                <RefreshCw
                  className={`h-4 w-4 ${retrying ? "animate-spin" : ""}`}
                  aria-hidden="true"
                />
                {retrying ? "Retrying alert…" : "Try sending the alert again"}
              </button>
              {retryError && (
                <p className="mt-1 text-xs text-danger">{retryError}</p>
              )}
              <p className="mt-1 text-xs text-muted">
                This can happen with no signal. The profile below still works.
              </p>
            </div>
          )}

          <button
            type="button"
            onClick={onDismiss}
            className={`flex min-h-[48px] w-full items-center justify-center rounded-lg px-4 py-3 text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
              isFailed
                ? "border border-border bg-surface text-navy hover:bg-bg"
                : "bg-navy text-white hover:bg-navy/90"
            }`}
          >
            View emergency profile
          </button>
        </div>
      </div>
    </div>
  );
}
