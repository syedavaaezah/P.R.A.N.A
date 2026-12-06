/**
 * Shared Public Emergency View (S12) used by /e/:token and S9 "Preview what responders see".
 * Matches Tabs version Help now.png, Tabs version Medical details.png, and
 * Emergency page by scenario.png, adhering strictly to v4 spec rules.
 */

import { useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Info,
  Loader2,
  Phone,
} from "lucide-react";
import type { PublicEmergencyResponse } from "../../api/emergency";
import type { BottomSheetAlertState } from "./EmergencyBottomSheet";
import { HelpNowTab } from "./HelpNowTab";
import { MedicalDetailsTab } from "./MedicalDetailsTab";
import {
  formatMedSummary,
  formatTimeInZone,
  isCooldownAlertStatus,
  sanitizeTelHref,
} from "./formatters";

export interface EmergencyViewProps {
  profile: PublicEmergencyResponse;
  alertState?: BottomSheetAlertState;
  isPreview?: boolean;
  timezone?: string;
  onOpenAlertSheet?: () => void;
}

export function EmergencyView({
  profile,
  alertState,
  isPreview = false,
  timezone,
  onOpenAlertSheet,
}: EmergencyViewProps) {
  const [activeTab, setActiveTab] = useState<"help" | "details">("help");

  const ambulance = profile.emergency_numbers?.ambulance || "108";
  const general = profile.emergency_numbers?.general || "112";

  const displayName = profile.surname_initial
    ? `${profile.first_name} ${profile.surname_initial}.`
    : profile.first_name;

  const displayBloodGroup =
    profile.blood_group === "unknown"
      ? "Unknown"
      : profile.blood_group || "Unknown";

  const allergiesSummary =
    profile.allergies.length > 0 ? profile.allergies.join(", ") : "none known";
  const medsSummary = formatMedSummary(profile.medications);

  const hasUnreviewedGuidance = profile.guidance.some((g) => !g.reviewed);

  const contact1 = profile.contacts[0];
  const contact2 = profile.contacts[1];
  const contact1Tel = sanitizeTelHref(contact1?.phone);
  const contact2Tel = sanitizeTelHref(contact2?.phone);

  const renderAlertStatusLine = () => {
    if (isPreview) {
      return (
        <div className="flex items-center gap-1.5 text-xs font-medium text-muted">
          <Info className="h-3.5 w-3.5 shrink-0 text-primary" aria-hidden="true" />
          <span>
            Preview mode — when scanned, alerts go to configured family contacts.
          </span>
        </div>
      );
    }
    if (!alertState) return null;

    if (alertState.kind === "sending") {
      return (
        <button
          type="button"
          onClick={onOpenAlertSheet}
          className="inline-flex min-h-[36px] items-center gap-1.5 text-left text-xs font-semibold text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
        >
          <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" aria-hidden="true" />
          <span>Sending alert…</span>
        </button>
      );
    }

    if (alertState.kind === "error") {
      return (
        <button
          type="button"
          onClick={onOpenAlertSheet}
          className="inline-flex min-h-[36px] items-center gap-1.5 text-left text-xs font-semibold text-warning hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
        >
          <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>We could not alert family</span>
        </button>
      );
    }

    const { status, notified_at, contact_count } = alertState.data;
    const timeStr = formatTimeInZone(notified_at, timezone);

    if (status === "sent" || status === "partial") {
      return (
        <button
          type="button"
          onClick={onOpenAlertSheet}
          className="inline-flex min-h-[36px] items-center gap-1.5 text-left text-xs font-semibold text-success hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
        >
          <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>
            Alert sent to {contact_count} contact
            {contact_count === 1 ? "" : "s"}
            {timeStr ? ` at ${timeStr}` : ""}
          </span>
        </button>
      );
    }

    if (isCooldownAlertStatus(status)) {
      return (
        <button
          type="button"
          onClick={onOpenAlertSheet}
          className="inline-flex min-h-[36px] items-center gap-1.5 text-left text-xs font-semibold text-muted hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
        >
          <Info className="h-3.5 w-3.5 shrink-0 text-primary" aria-hidden="true" />
          <span>Contacts were recently notified.</span>
        </button>
      );
    }

    if (status === "no_contacts") {
      return (
        <button
          type="button"
          onClick={onOpenAlertSheet}
          className="inline-flex min-h-[36px] items-center gap-1.5 text-left text-xs font-semibold text-warning hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
        >
          <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>No contacts set</span>
        </button>
      );
    }

    if (status === "disabled") {
      return (
        <button
          type="button"
          onClick={onOpenAlertSheet}
          className="inline-flex min-h-[36px] items-center gap-1.5 text-left text-xs font-medium text-muted hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
        >
          <Info className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>Scan alerts turned off</span>
        </button>
      );
    }

    return (
      <button
        type="button"
        onClick={onOpenAlertSheet}
        className="inline-flex min-h-[36px] items-center gap-1.5 text-left text-xs font-semibold text-warning hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
      >
        <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span>We could not alert family</span>
      </button>
    );
  };

  return (
    <div className="mx-auto flex min-h-full w-full max-w-[480px] flex-col bg-bg text-text">
      <div className="flex-1 space-y-3 px-4 pb-24 pt-4">
        {/* 1. Top call row */}
        <div className="grid grid-cols-2 gap-3">
          <a
            href={`tel:${ambulance}`}
            className="flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg bg-danger px-3 py-2.5 text-center text-sm font-semibold text-white hover:bg-danger/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          >
            <Phone className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>Call {ambulance} ambulance</span>
          </a>
          <a
            href={`tel:${general}`}
            className="flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg bg-navy px-3 py-2.5 text-center text-sm font-semibold text-white hover:bg-navy/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          >
            <Phone className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>Call {general}</span>
          </a>
        </div>

        {/* 2. Identity + Blood group badge (no sex/gender per v4) */}
        <div className="flex items-center justify-between gap-3 rounded-xl border border-border bg-surface px-4 py-3 shadow-sm">
          <div className="min-w-0">
            <h1 className="truncate text-2xl font-bold text-navy">
              {displayName}
            </h1>
            <p className="mt-0.5 text-sm text-muted">
              {profile.age} · {displayBloodGroup} (patient-reported)
            </p>
          </div>
          <div className="shrink-0 rounded-lg border-2 border-navy/25 bg-surface px-3 py-1 text-center">
            <div className="text-[10px] font-bold uppercase tracking-wider text-navy">
              BLOOD
            </div>
            <div className="text-lg font-extrabold leading-tight text-navy">
              {displayBloodGroup}
            </div>
          </div>
        </div>

        {/* 3. Headline banner */}
        {profile.headline ? (
          <div className="rounded-xl border border-danger/20 bg-danger-soft px-4 py-3.5">
            <div className="text-base font-bold uppercase tracking-wide text-danger">
              {profile.headline.title}
            </div>
            <p className="mt-1 text-sm leading-snug text-danger/90">
              {profile.headline.text}
            </p>
          </div>
        ) : (
          <div className="rounded-xl border border-border bg-surface px-4 py-3.5">
            <div className="text-sm font-bold uppercase tracking-wide text-navy">
              {profile.conditions.length > 0
                ? profile.conditions[0].label
                : "NO CONDITIONS RECORDED"}
            </div>
            <p className="mt-1 text-sm leading-snug text-muted">
              Treat as a general emergency. Check breathing and responsiveness.
            </p>
          </div>
        )}

        {/* 4. Summary & 5. Alert status line */}
        <div className="space-y-1 px-0.5">
          <p className="text-xs leading-relaxed text-text">
            <span className="font-semibold">Allergies:</span> {allergiesSummary}{" "}
            · <span className="font-semibold">Meds:</span> {medsSummary}
          </p>
          {renderAlertStatusLine()}
        </div>

        {/* 6. Segmented control: Help now | Medical details */}
        <div
          className="grid grid-cols-2 gap-2.5"
          role="tablist"
          aria-label="Emergency information sections"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "help"}
            onClick={() => setActiveTab("help")}
            className={`min-h-[44px] rounded-lg px-4 py-2.5 text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
              activeTab === "help"
                ? "bg-navy text-white"
                : "border border-navy/30 bg-surface text-navy hover:bg-primary-soft"
            }`}
          >
            Help now
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "details"}
            onClick={() => setActiveTab("details")}
            className={`min-h-[44px] rounded-lg px-4 py-2.5 text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
              activeTab === "details"
                ? "bg-navy text-white"
                : "border border-navy/30 bg-surface text-navy hover:bg-primary-soft"
            }`}
          >
            Medical details
          </button>
        </div>

        {/* 7 & 8. Tab panel */}
        <div role="tabpanel">
          {activeTab === "help" ? (
            <HelpNowTab
              guidance={profile.guidance}
              headlineKey={profile.headline?.key ?? null}
              ambulanceNumber={ambulance}
            />
          ) : (
            <MedicalDetailsTab
              bloodGroup={profile.blood_group}
              bloodGroupNote={profile.blood_group_note}
              allergies={profile.allergies}
              medications={profile.medications}
              conditions={profile.conditions}
              contacts={profile.contacts}
              notes={profile.notes}
              updatedAt={profile.updated_at}
              enteredBy={profile.entered_by}
              timezone={timezone}
            />
          )}
        </div>

        {/* 10. Footer disclaimers */}
        <footer className="space-y-1 pt-2 text-center text-xs text-muted">
          <p>Information entered by the patient. Not a medical record.</p>
          <p>Prototype using synthetic data, not a certified medical system.</p>
          {hasUnreviewedGuidance && (
            <p className="font-medium text-warning">
              Guidance not yet clinically reviewed (prototype)
            </p>
          )}
        </footer>
      </div>

      {/* 9. Sticky bottom bar (second contact or Call 112 if 1 contact) */}
      <div
        className={`${
          isPreview ? "sticky bottom-0" : "fixed bottom-0 left-0 right-0 z-30"
        } border-t border-border bg-surface/95 backdrop-blur`}
      >
        <div className="mx-auto grid max-w-[480px] grid-cols-2 gap-2.5 px-4 py-3">
          {contact1 && contact1Tel ? (
            <a
              href={contact1Tel}
              className="flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg border border-navy bg-surface px-3 py-2 text-center text-xs font-semibold text-navy hover:bg-primary-soft focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            >
              <Phone className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="truncate">
                Call {contact1.name} ({contact1.relation})
              </span>
            </a>
          ) : (
            <a
              href={`tel:${ambulance}`}
              className="flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg bg-danger px-3 py-2 text-center text-xs font-semibold text-white hover:bg-danger/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            >
              <Phone className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>Call {ambulance} ambulance</span>
            </a>
          )}

          {contact2 && contact2Tel ? (
            <a
              href={contact2Tel}
              className="flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg border border-navy bg-surface px-3 py-2 text-center text-xs font-semibold text-navy hover:bg-primary-soft focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            >
              <Phone className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="truncate">
                Call {contact2.name} ({contact2.relation})
              </span>
            </a>
          ) : (
            <a
              href={`tel:${general}`}
              className="flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg border border-navy bg-surface px-3 py-2 text-center text-xs font-semibold text-navy hover:bg-primary-soft focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            >
              <Phone className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>Call {general}</span>
            </a>
          )}
        </div>
      </div>
    </div>
  );
}
