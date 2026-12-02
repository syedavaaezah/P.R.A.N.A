/**
 * Pending emergency-profile suggestions banner (S9 Profile tab).
 * Suggestions are never applied automatically; patient approves or dismisses.
 */

import { Check, Sparkles, X } from "lucide-react";
import type { EmergencySuggestionItem } from "../../api/emergency";
import { formatSuggestionLabel } from "../../components/emergency/formatters";

export interface EmergencySuggestionsBannerProps {
  suggestions: EmergencySuggestionItem[];
  actingId: string | null;
  error: string | null;
  onApprove: (id: string) => void;
  onDismiss: (id: string) => void;
}

export function EmergencySuggestionsBanner({
  suggestions,
  actingId,
  error,
  onApprove,
  onDismiss,
}: EmergencySuggestionsBannerProps) {
  if (suggestions.length === 0) return null;

  return (
    <section
      aria-label="Suggested updates for your emergency profile"
      className="rounded-xl border border-warning/40 bg-warning-soft p-4"
    >
      <div className="flex items-center gap-2">
        <Sparkles className="h-4 w-4 shrink-0 text-warning" aria-hidden="true" />
        <h2 className="text-sm font-semibold text-text">
          {suggestions.length} suggested update
          {suggestions.length === 1 ? "" : "s"} for your emergency profile
        </h2>
      </div>
      <p className="mt-1 text-xs text-muted">
        Suggestions come from your confirmed prescriptions and never update your
        profile without your approval.
      </p>

      {error && (
        <p className="mt-2 text-xs font-medium text-danger" role="alert">
          {error}
        </p>
      )}

      <ul className="mt-3 space-y-2.5">
        {suggestions.map((item) => {
          const isBusy = actingId === item.id;
          return (
            <li
              key={item.id}
              className="flex flex-col justify-between gap-3 rounded-lg border border-border bg-surface p-3 sm:flex-row sm:items-center"
            >
              <div className="min-w-0">
                <p className="text-sm font-medium text-text">
                  {formatSuggestionLabel(item)}
                </p>
                {item.reason && (
                  <p className="mt-0.5 text-xs text-muted">{item.reason}</p>
                )}
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <button
                  type="button"
                  onClick={() => onApprove(item.id)}
                  disabled={actingId !== null}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg bg-primary px-3 py-2 text-xs font-semibold text-white hover:bg-primary-dark focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:opacity-50"
                >
                  <Check className="h-3.5 w-3.5" aria-hidden="true" />
                  {isBusy ? "Applying…" : "Add"}
                </button>
                <button
                  type="button"
                  onClick={() => onDismiss(item.id)}
                  disabled={actingId !== null}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-border bg-surface px-3 py-2 text-xs font-medium text-text hover:bg-bg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:opacity-50"
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                  Dismiss
                </button>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
