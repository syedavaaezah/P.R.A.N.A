/**
 * First-aid "Help now" tab for S12 Public Emergency Page & S9 Responder Preview.
 * Matches Tabs version Help now.png + v4 multi-condition collapsible & fallback rules.
 */

import { useState } from "react";
import { Check, ChevronDown, ChevronRight, Phone, X } from "lucide-react";
import type { EmergencyGuidanceItem } from "../../api/emergency";

export interface HelpNowTabProps {
  guidance: EmergencyGuidanceItem[];
  headlineKey: string | null;
  ambulanceNumber: string;
}

interface GuidanceSectionProps {
  item: EmergencyGuidanceItem;
  ambulanceNumber: string;
}

function GuidanceSection({ item, ambulanceNumber }: GuidanceSectionProps) {
  return (
    <div className="space-y-3">
      {item.look_for && (
        <p className="text-sm leading-relaxed text-text">
          <span className="font-semibold">Look for:</span> {item.look_for}
        </p>
      )}

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="rounded-xl border border-border bg-surface p-4">
          <h3 className="text-xs font-bold uppercase tracking-wide text-success">
            DO
          </h3>
          <ul className="mt-2.5 space-y-2">
            {item.do.map((step, index) => (
              <li
                key={`${item.key}-do-${index}`}
                className="flex items-start gap-2 text-sm leading-snug text-text"
              >
                <Check
                  className="mt-0.5 h-4 w-4 shrink-0 text-success"
                  aria-hidden="true"
                />
                <span>{step}</span>
              </li>
            ))}
          </ul>
        </div>

        <div className="rounded-xl border border-border bg-surface p-4">
          <h3 className="text-xs font-bold uppercase tracking-wide text-danger">
            DON&apos;T
          </h3>
          <ul className="mt-2.5 space-y-2">
            {item.dont.map((step, index) => (
              <li
                key={`${item.key}-dont-${index}`}
                className="flex items-start gap-2 text-sm leading-snug text-text"
              >
                <X
                  className="mt-0.5 h-4 w-4 shrink-0 text-danger"
                  aria-hidden="true"
                />
                <span>{step}</span>
              </li>
            ))}
          </ul>
        </div>
      </div>

      {item.call_108_if.length > 0 && (
        <div className="rounded-xl border border-danger bg-surface p-4">
          <h3 className="text-xs font-bold uppercase tracking-wide text-danger">
            CALL {ambulanceNumber} IF
          </h3>
          <ul className="mt-2 space-y-1.5">
            {item.call_108_if.map((trigger, index) => (
              <li
                key={`${item.key}-108-${index}`}
                className="text-sm leading-snug text-text"
              >
                {trigger}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

export function HelpNowTab({
  guidance,
  headlineKey,
  ambulanceNumber,
}: HelpNowTabProps) {
  const [expandedKeys, setExpandedKeys] = useState<Record<string, boolean>>({});

  if (guidance.length === 0) {
    return (
      <div className="rounded-xl border border-border bg-surface p-4">
        <p className="text-sm leading-relaxed text-text">
          No specific guidance on file. If the person is unresponsive or not
          breathing normally, call {ambulanceNumber} and start CPR if you are
          trained.
        </p>
        <a
          href={`tel:${ambulanceNumber}`}
          className="mt-3 inline-flex min-h-[44px] items-center gap-2 rounded-lg bg-danger px-4 py-2 text-sm font-semibold text-white hover:bg-danger/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
        >
          <Phone className="h-4 w-4" aria-hidden="true" />
          Call {ambulanceNumber} ambulance
        </a>
      </div>
    );
  }

  const ordered = [...guidance].sort((a, b) => {
    if (a.key === headlineKey) return -1;
    if (b.key === headlineKey) return 1;
    return 0;
  });

  const [primary, ...secondary] = ordered;

  const toggleKey = (key: string) => {
    setExpandedKeys((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  return (
    <div className="space-y-4">
      <GuidanceSection item={primary} ambulanceNumber={ambulanceNumber} />

      {secondary.length > 0 && (
        <div className="space-y-2.5 pt-1">
          {secondary.map((item) => {
            const isOpen = Boolean(expandedKeys[item.key]);
            return (
              <div
                key={item.key}
                className="rounded-xl border border-border bg-surface"
              >
                <button
                  type="button"
                  aria-expanded={isOpen}
                  onClick={() => toggleKey(item.key)}
                  className="flex min-h-[44px] w-full items-center justify-between px-4 py-3 text-left text-sm font-semibold text-navy hover:bg-bg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                >
                  <span>Also: {item.display_name}</span>
                  {isOpen ? (
                    <ChevronDown className="h-4 w-4 shrink-0" aria-hidden="true" />
                  ) : (
                    <ChevronRight className="h-4 w-4 shrink-0" aria-hidden="true" />
                  )}
                </button>
                {isOpen && (
                  <div className="border-t border-border p-4">
                    <GuidanceSection
                      item={item}
                      ambulanceNumber={ambulanceNumber}
                    />
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
