/**
 * Formatting, validation, and safe tel-link helpers for Emergency UI.
 * All timestamps default to Asia/Kolkata (IST) per spec/02_DESIGN_UI.md §8.
 */

import type {
  ConfirmedRecordItem,
  EmergencyMedicationItem,
  EmergencySuggestionItem,
} from "../../api/emergency";

export const DEFAULT_TIMEZONE = "Asia/Kolkata";
export const MAX_ALLERGIES = 20;
export const MAX_CONDITIONS = 20;
export const MAX_CHIP_LENGTH = 60;
export const MAX_MEDICATIONS = 8;
export const MAX_NOTES_LENGTH = 200;
export const MAX_CONTACTS = 2;

export function formatTimeInZone(
  isoString: string | null | undefined,
  timezone = DEFAULT_TIMEZONE,
): string {
  if (!isoString) return "";
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return "";
  try {
    return new Intl.DateTimeFormat("en-IN", {
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
      timeZone: timezone,
    }).format(date);
  } catch {
    return new Intl.DateTimeFormat("en-IN", {
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
      timeZone: DEFAULT_TIMEZONE,
    }).format(date);
  }
}

export function formatDateInZone(
  isoString: string | null | undefined,
  timezone = DEFAULT_TIMEZONE,
): string {
  if (!isoString) return "";
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return "";
  try {
    return new Intl.DateTimeFormat("en-GB", {
      day: "numeric",
      month: "short",
      year: "numeric",
      timeZone: timezone,
    }).format(date);
  } catch {
    return new Intl.DateTimeFormat("en-GB", {
      day: "numeric",
      month: "short",
      year: "numeric",
      timeZone: DEFAULT_TIMEZONE,
    }).format(date);
  }
}

export function formatDateTimeInZone(
  isoString: string | null | undefined,
  timezone = DEFAULT_TIMEZONE,
): string {
  const datePart = formatDateInZone(isoString, timezone);
  const timePart = formatTimeInZone(isoString, timezone);
  if (!datePart) return "";
  return timePart ? `${datePart}, ${timePart}` : datePart;
}

export function sanitizeTelHref(phone: string | null | undefined): string | null {
  if (!phone) return null;
  const cleaned = phone.replace(/[^+\d]/g, "");
  return cleaned ? `tel:${cleaned}` : null;
}

export function isCooldownAlertStatus(status: string): boolean {
  return status === "cooldown" || status === "suppressed_cooldown";
}

export function formatMedSummary(medications: EmergencyMedicationItem[]): string {
  if (medications.length === 0) return "none recorded";
  const shown = medications.slice(0, 3).map((m) =>
    m.dose ? `${m.name} ${m.dose}` : m.name,
  );
  const extra = medications.length - shown.length;
  return extra > 0 ? `${shown.join(", ")} +${extra} more` : shown.join(", ");
}

export function extractPrescriptionMedSuggestions(
  records: ConfirmedRecordItem[],
): EmergencyMedicationItem[] {
  const seen = new Set<string>();
  const results: EmergencyMedicationItem[] = [];

  for (const record of records) {
    if (!record.confirmed || record.record_type !== "prescription_item") continue;
    const rawName = record.fields?.drug_name;
    const rawStrength = record.fields?.strength;
    const name = typeof rawName === "string" ? rawName.trim() : "";
    const dose = typeof rawStrength === "string" ? rawStrength.trim() : "";
    if (!name) continue;
    const key = `${name.toLowerCase()}::${dose.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    results.push({ name, dose });
  }
  return results;
}

export function formatSuggestionLabel(item: EmergencySuggestionItem): string {
  const p = item.payload ?? {};
  const str = (key: string): string =>
    typeof p[key] === "string" ? String(p[key]).trim() : "";

  if (item.kind === "add_medication") {
    const name = str("name") || str("drug_name");
    const dose = str("dose") || str("strength");
    const label = [name, dose].filter(Boolean).join(" ");
    return label
      ? `Add ${label} to your emergency medications?`
      : item.reason;
  }
  if (item.kind === "add_condition") {
    const cond = str("label") || str("condition_label");
    const drug = str("drug") || str("drug_name");
    if (drug && cond) {
      return `${drug} is commonly used for ${cond}. Add ${cond} to your conditions? Only you know your diagnosis.`;
    }
    return cond ? `Add ${cond} to your conditions?` : item.reason;
  }
  if (item.kind === "remove_medication") {
    const name = str("name") || str("drug_name");
    const endedOn = str("ended_on");
    if (name && endedOn) {
      return `Your reminder plan for ${name} ended on ${endedOn}. Remove it from your emergency medications?`;
    }
    return name
      ? `Remove ${name} from your emergency medications?`
      : item.reason;
  }
  return item.reason;
}

export function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
}

export function triggerBase64PngDownload(
  base64: string,
  filename = "prana-emergency-qr.png",
): void {
  const byteChars = atob(base64);
  const byteNumbers = new Array<number>(byteChars.length);
  for (let i = 0; i < byteChars.length; i += 1) {
    byteNumbers[i] = byteChars.charCodeAt(i);
  }
  const blob = new Blob([new Uint8Array(byteNumbers)], { type: "image/png" });
  const blobUrl = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = blobUrl;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(blobUrl);
}
