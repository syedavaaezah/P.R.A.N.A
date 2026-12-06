import React, { useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { FREQUENCY_PRESETS, filterDrugSuggestions } from './drugSuggestions';
import type { OcrPrescriptionFields, OcrPrescriptionItem } from './types';

interface AssistedEntryFormProps {
  items: OcrPrescriptionItem[];
  fallbackMessage?: string | null;
  onUpdateField: (
    itemIndex: number,
    fieldName: keyof OcrPrescriptionFields,
    nextValue: string,
    opts?: { text?: string | null },
  ) => void;
  onAddMedicine: () => void;
  onRemoveMedicine: (itemIndex: number) => void;
}

export const AssistedEntryForm: React.FC<AssistedEntryFormProps> = ({
  items,
  fallbackMessage,
  onUpdateField,
  onAddMedicine,
  onRemoveMedicine,
}) => {
  const [openAutocompleteIdx, setOpenAutocompleteIdx] = useState<number | null>(null);

  return (
    <div className="space-y-4">
      {fallbackMessage && (
        <div
          role="status"
          className="rounded-xl border border-warning bg-warning-soft px-4 py-3 text-sm font-medium text-text"
        >
          {fallbackMessage}
        </div>
      )}

      {items.map((item, idx) => {
        const f = item.fields;
        const suggestions = filterDrugSuggestions(f.drug_name.value, 8);
        const showDropdown = openAutocompleteIdx === idx && suggestions.length > 0;

        return (
          <div
            key={item.item_id}
            className="rounded-xl border border-border bg-surface p-4 shadow-sm space-y-3"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-text">Medicine {idx + 1}</h3>
              {items.length > 1 && (
                <button
                  type="button"
                  onClick={() => onRemoveMedicine(idx)}
                  className="inline-flex min-h-[44px] items-center gap-1 rounded-lg px-2.5 text-xs font-medium text-muted hover:bg-danger-soft hover:text-danger focus:outline-none focus:ring-2 focus:ring-primary"
                >
                  <Trash2 className="h-4 w-4" aria-hidden="true" />
                  Remove
                </button>
              )}
            </div>

            <div className="relative">
              <label
                htmlFor={`assisted-drug-${idx}`}
                className="mb-1 block text-xs font-semibold text-text"
              >
                Drug name <span className="text-danger">*</span>
              </label>
              <input
                id={`assisted-drug-${idx}`}
                type="text"
                autoComplete="off"
                placeholder="Start typing medicine name (e.g. Metformin)"
                value={f.drug_name.value}
                onFocus={() => setOpenAutocompleteIdx(idx)}
                onBlur={() => setTimeout(() => setOpenAutocompleteIdx((cur) => (cur === idx ? null : cur)), 150)}
                onChange={(e) => {
                  onUpdateField(idx, 'drug_name', e.target.value);
                  setOpenAutocompleteIdx(idx);
                }}
                className="min-h-[44px] w-full rounded-lg border border-border bg-bg px-3 py-2 text-sm text-text focus:outline-none focus:ring-2 focus:ring-primary"
              />
              {showDropdown && (
                <ul
                  role="listbox"
                  aria-label="Drug name suggestions"
                  className="absolute z-20 mt-1 max-h-48 w-full overflow-y-auto rounded-lg border border-border bg-surface shadow-md"
                >
                  {suggestions.map((name) => (
                    <li key={name}>
                      <button
                        type="button"
                        onMouseDown={(e) => {
                          e.preventDefault();
                          onUpdateField(idx, 'drug_name', name);
                          setOpenAutocompleteIdx(null);
                        }}
                        className="flex min-h-[44px] w-full items-center px-3 py-2 text-left text-sm text-text hover:bg-primary-soft hover:text-primary"
                      >
                        {name}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label
                  htmlFor={`assisted-strength-${idx}`}
                  className="mb-1 block text-xs font-semibold text-text"
                >
                  Dose / Strength <span className="text-danger">*</span>
                </label>
                <input
                  id={`assisted-strength-${idx}`}
                  type="text"
                  placeholder="e.g. 500 mg"
                  value={f.strength.value}
                  onChange={(e) => onUpdateField(idx, 'strength', e.target.value)}
                  className="min-h-[44px] w-full rounded-lg border border-border bg-bg px-3 py-2 text-sm text-text focus:outline-none focus:ring-2 focus:ring-primary"
                />
              </div>

              <div>
                <label
                  htmlFor={`assisted-duration-${idx}`}
                  className="mb-1 block text-xs font-semibold text-text"
                >
                  Duration
                </label>
                <input
                  id={`assisted-duration-${idx}`}
                  type="text"
                  placeholder="e.g. 30 days"
                  value={f.duration.value}
                  onChange={(e) => onUpdateField(idx, 'duration', e.target.value)}
                  className="min-h-[44px] w-full rounded-lg border border-border bg-bg px-3 py-2 text-sm text-text focus:outline-none focus:ring-2 focus:ring-primary"
                />
              </div>
            </div>

            <div>
              <label
                htmlFor={`assisted-freq-${idx}`}
                className="mb-1 block text-xs font-semibold text-text"
              >
                Frequency
              </label>
              <div className="mb-2 flex flex-wrap gap-1.5">
                {FREQUENCY_PRESETS.map((preset) => {
                  const active = f.frequency.value.trim().toUpperCase() === preset.code;
                  return (
                    <button
                      key={preset.code}
                      type="button"
                      onClick={() =>
                        onUpdateField(idx, 'frequency', preset.code, { text: preset.text })
                      }
                      className={`min-h-[36px] rounded-full border px-3 py-1 text-xs font-medium transition-colors focus:outline-none focus:ring-2 focus:ring-primary ${
                        active
                          ? 'border-primary bg-primary-soft text-primary'
                          : 'border-border bg-surface text-text hover:bg-bg'
                      }`}
                    >
                      {preset.label}
                    </button>
                  );
                })}
              </div>
              <input
                id={`assisted-freq-${idx}`}
                type="text"
                placeholder="e.g. 1-0-1 or BD"
                value={f.frequency.value}
                onChange={(e) => onUpdateField(idx, 'frequency', e.target.value)}
                className="min-h-[44px] w-full rounded-lg border border-border bg-bg px-3 py-2 text-sm text-text focus:outline-none focus:ring-2 focus:ring-primary"
              />
            </div>

            <div>
              <label
                htmlFor={`assisted-timing-${idx}`}
                className="mb-1 block text-xs font-semibold text-text"
              >
                Timing
              </label>
              <input
                id={`assisted-timing-${idx}`}
                type="text"
                placeholder="Before food / After food / With food"
                value={f.timing.value}
                onChange={(e) => onUpdateField(idx, 'timing', e.target.value)}
                className="min-h-[44px] w-full rounded-lg border border-border bg-bg px-3 py-2 text-sm text-text focus:outline-none focus:ring-2 focus:ring-primary"
              />
            </div>
          </div>
        );
      })}

      <button
        type="button"
        onClick={onAddMedicine}
        className="inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-primary bg-surface px-4 py-2 text-sm font-semibold text-primary hover:bg-primary-soft focus:outline-none focus:ring-2 focus:ring-primary"
      >
        <Plus className="h-4 w-4" aria-hidden="true" />
        Add medicine
      </button>
    </div>
  );
};
