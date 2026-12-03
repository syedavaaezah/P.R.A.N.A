/**
 * "Medical details" tab for S12 Public Emergency Page & S9 Responder Preview.
 * Matches Tabs version Medical details.png with v4 rules:
 * - No sex/gender, no Devices row, no Advance Directive row.
 * - Includes Blood group note, Allergies, Medication, Conditions, Family call rows, Notes.
 */

import { CheckCircle2, Phone } from "lucide-react";
import type {
  EmergencyConditionItem,
  EmergencyMedicationItem,
  PublicEmergencyContact,
} from "../../api/emergency";
import { formatDateInZone, sanitizeTelHref } from "./formatters";

export interface MedicalDetailsTabProps {
  bloodGroup: string;
  bloodGroupNote: string;
  allergies: string[];
  medications: EmergencyMedicationItem[];
  conditions: EmergencyConditionItem[];
  contacts: PublicEmergencyContact[];
  notes: string;
  updatedAt: string;
  enteredBy: string;
  timezone?: string;
}

function PatientConfirmedBadge({ label = "Confirmed by patient" }: { label?: string }) {
  return (
    <span className="mt-1.5 inline-flex items-center gap-1 rounded-full bg-bg px-2.5 py-0.5 text-xs font-medium text-muted">
      <CheckCircle2 className="h-3 w-3 text-success" aria-hidden="true" />
      {label}
    </span>
  );
}

export function MedicalDetailsTab({
  bloodGroup,
  bloodGroupNote,
  allergies,
  medications,
  conditions,
  contacts,
  notes,
  updatedAt,
  enteredBy,
  timezone,
}: MedicalDetailsTabProps) {
  const formattedUpdated = formatDateInZone(updatedAt, timezone);
  const displayBloodGroup =
    bloodGroup === "unknown" ? "Unknown" : bloodGroup || "Unknown";

  return (
    <div className="rounded-xl border border-border bg-surface p-4 shadow-sm">
      <dl className="divide-y divide-border">
        <div className="grid grid-cols-3 gap-3 py-3 first:pt-0">
          <dt className="text-sm text-muted">Blood group</dt>
          <dd className="col-span-2 text-sm text-text">
            <div className="font-semibold">{displayBloodGroup}</div>
            <span className="mt-1.5 inline-block rounded-full bg-bg px-2.5 py-0.5 text-xs font-medium text-muted">
              {bloodGroupNote || "Patient-reported. Not for transfusion decisions."}
            </span>
          </dd>
        </div>

        <div className="grid grid-cols-3 gap-3 py-3">
          <dt className="text-sm text-muted">Allergies</dt>
          <dd className="col-span-2 text-sm text-text">
            <div>
              {allergies.length > 0 ? allergies.join(", ") : "None known"}
            </div>
            <PatientConfirmedBadge />
          </dd>
        </div>

        <div className="grid grid-cols-3 gap-3 py-3">
          <dt className="text-sm text-muted">Medication</dt>
          <dd className="col-span-2 text-sm text-text">
            {medications.length > 0 ? (
              <ul className="space-y-1">
                {medications.slice(0, 8).map((med, idx) => (
                  <li key={`${med.name}-${idx}`}>
                    <span className="font-medium">{med.name}</span>
                    {med.dose ? ` ${med.dose}` : ""}
                  </li>
                ))}
              </ul>
            ) : (
              <div>None recorded</div>
            )}
            <PatientConfirmedBadge />
          </dd>
        </div>

        <div className="grid grid-cols-3 gap-3 py-3">
          <dt className="text-sm text-muted">Conditions</dt>
          <dd className="col-span-2 text-sm text-text">
            {conditions.length > 0 ? (
              <div>{conditions.map((c) => c.label).join(", ")}</div>
            ) : (
              <div>None recorded</div>
            )}
            <PatientConfirmedBadge />
          </dd>
        </div>

        {notes.trim() !== "" && (
          <div className="grid grid-cols-3 gap-3 py-3">
            <dt className="text-sm text-muted">Notes</dt>
            <dd className="col-span-2 text-sm text-text">
              <div className="whitespace-pre-line">{notes}</div>
              <PatientConfirmedBadge />
            </dd>
          </div>
        )}

        <div className="grid grid-cols-3 gap-3 py-3">
          <dt className="text-sm text-muted">Family</dt>
          <dd className="col-span-2 space-y-2 text-sm text-text">
            {contacts.length > 0 ? (
              contacts.map((contact, idx) => {
                const telHref = sanitizeTelHref(contact.phone);
                return (
                  <div
                    key={`${contact.name}-${idx}`}
                    className="flex items-center justify-between gap-2"
                  >
                    <div>
                      <span className="font-medium">{contact.name}</span>{" "}
                      <span className="text-muted">({contact.relation})</span>
                    </div>
                    {telHref ? (
                      <a
                        href={telHref}
                        className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-navy/30 px-3 py-1.5 text-xs font-semibold text-navy hover:bg-primary-soft focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                      >
                        <Phone className="h-3.5 w-3.5" aria-hidden="true" />
                        Call
                      </a>
                    ) : (
                      <span className="text-xs text-muted">No phone</span>
                    )}
                  </div>
                );
              })
            ) : (
              <div className="text-muted">No emergency contacts set</div>
            )}
          </dd>
        </div>
      </dl>

      <div className="mt-3 border-t border-border pt-3 text-xs text-muted">
        {formattedUpdated ? `Updated ${formattedUpdated} · ` : ""}
        Entered by {enteredBy || "patient"}
      </div>
    </div>
  );
}
