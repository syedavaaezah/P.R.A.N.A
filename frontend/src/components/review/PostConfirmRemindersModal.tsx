import React, { useState } from 'react';
import { Bell, CheckCircle2, X } from 'lucide-react';
import type { ReminderDefaultItem } from './types';

interface PostConfirmRemindersModalProps {
  open: boolean;
  defaults: ReminderDefaultItem[];
  isHandwritten: boolean;
  suggestionsCreated: number;
  onSaveReminders: (selected: ReminderDefaultItem[]) => Promise<void>;
  onSkip: () => void;
}

export const PostConfirmRemindersModal: React.FC<PostConfirmRemindersModalProps> = ({
  open,
  defaults,
  isHandwritten,
  suggestionsCreated,
  onSaveReminders,
  onSkip,
}) => {
  const [selectedIds, setSelectedIds] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(defaults.map((d) => [d.record_id, true])),
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!open) return null;

  const toggle = (id: string) => {
    setSelectedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const handleSave = async () => {
    const chosen = defaults.filter((d) => selectedIds[d.record_id] !== false);
    if (chosen.length === 0) {
      onSkip();
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await onSaveReminders(chosen);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save reminders.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="post-confirm-reminders-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-text/50 p-4"
    >
      <div className="w-full max-w-lg rounded-xl border border-border bg-surface p-6 shadow-xl">
        <div className="mb-3 flex items-start justify-between gap-3">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="h-5 w-5 text-success" aria-hidden="true" />
            <h2 id="post-confirm-reminders-title" className="text-lg font-semibold text-text">
              Record confirmed
            </h2>
          </div>
          <button
            type="button"
            onClick={onSkip}
            aria-label="Close"
            className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg text-muted hover:bg-bg focus:outline-none focus:ring-2 focus:ring-primary"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {suggestionsCreated > 0 && (
          <div className="mb-3 rounded-lg border border-primary/30 bg-primary-soft px-3 py-2 text-xs font-medium text-primary">
            {suggestionsCreated} suggested update{suggestionsCreated > 1 ? 's' : ''} added for your Emergency QR profile. Review them on Home or Emergency QR.
          </div>
        )}

        {defaults.length > 0 ? (
          <>
            <p className="mb-3 flex items-center gap-2 text-sm font-medium text-text">
              <Bell className="h-4 w-4 text-primary" aria-hidden="true" />
              Set up reminders for these medicines?
            </p>

            {isHandwritten && (
              <p className="mb-3 rounded-lg border border-warning bg-warning-soft px-3 py-2 text-xs font-medium text-text">
                This came from handwriting. Please check the doses.
              </p>
            )}

            <div className="mb-4 max-h-64 space-y-2 overflow-y-auto">
              {defaults.map((item) => {
                const checked = selectedIds[item.record_id] !== false;
                return (
                  <label
                    key={item.record_id}
                    className="flex cursor-pointer items-start gap-3 rounded-lg border border-border bg-bg p-3"
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggle(item.record_id)}
                      className="mt-1 h-4 w-4 rounded border-border text-primary focus:ring-primary"
                    />
                    <div className="text-sm">
                      <div className="font-semibold text-text">
                        {item.drug_name} <span className="font-normal text-muted">{item.dose_text}</span>
                      </div>
                      <div className="text-xs text-muted">
                        {item.as_needed
                          ? 'As needed (no fixed reminder times)'
                          : item.times.length > 0
                            ? item.times.map((t) => `${t.relation} ${t.anchor} (${t.resolved_time})`).join(' · ')
                            : 'Add dose times in Reminder editor'}
                      </div>
                    </div>
                  </label>
                );
              })}
            </div>
          </>
        ) : (
          <p className="mb-4 text-sm text-muted">
            Your confirmed records are now saved to your timeline and lab trends.
          </p>
        )}

        {error && (
          <p className="mb-3 rounded-lg bg-danger-soft px-3 py-2 text-xs text-danger">{error}</p>
        )}

        <div className="flex justify-end gap-2">
          <button
            type="button"
            disabled={saving}
            onClick={onSkip}
            className="min-h-[44px] rounded-lg border border-border bg-surface px-4 py-2 text-sm font-medium text-text hover:bg-bg focus:outline-none focus:ring-2 focus:ring-primary"
          >
            {defaults.length > 0 ? 'Skip' : 'Done'}
          </button>
          {defaults.length > 0 && (
            <button
              type="button"
              disabled={saving}
              onClick={handleSave}
              className="min-h-[44px] rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-white hover:bg-primary-dark disabled:opacity-50 focus:outline-none focus:ring-2 focus:ring-primary"
            >
              {saving ? 'Saving...' : 'Save reminders'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
