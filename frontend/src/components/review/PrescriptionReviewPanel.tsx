import React from 'react';
import { Trash2 } from 'lucide-react';
import { FieldWithConfidence } from './FieldWithConfidence';
import type { OcrPrescriptionFields, OcrPrescriptionItem } from './types';

interface PrescriptionReviewPanelProps {
  items: OcrPrescriptionItem[];
  activeFieldKey: string | null;
  registerInputRef: (key: string) => (el: HTMLInputElement | null) => void;
  onFocusField: (key: string) => void;
  onUpdateField: (
    itemIndex: number,
    fieldName: keyof OcrPrescriptionFields,
    nextValue: string,
    opts?: { clearFlag?: boolean },
  ) => void;
  onRemoveItem: (itemIndex: number) => void;
}

export const PrescriptionReviewPanel: React.FC<PrescriptionReviewPanelProps> = ({
  items,
  activeFieldKey,
  registerInputRef,
  onFocusField,
  onUpdateField,
  onRemoveItem,
}) => {
  if (items.length === 0) {
    return (
      <div className="rounded-xl border border-border bg-surface p-6 text-center text-sm text-muted">
        No medicines extracted yet. Use <strong>Add item manually</strong> below to enter a medicine.
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {items.map((item, idx) => {
        const prefix = `items.${idx}`;
        const f = item.fields;
        return (
          <div
            key={item.item_id}
            className="rounded-xl border border-border bg-surface p-4 shadow-sm"
          >
            <div className="mb-3 flex items-center justify-between">
              <h3 className="text-base font-semibold text-text">
                Medicine {idx + 1}
              </h3>
              <button
                type="button"
                onClick={() => onRemoveItem(idx)}
                className="inline-flex min-h-[44px] items-center gap-1 rounded-lg px-2.5 text-xs font-medium text-muted hover:bg-danger-soft hover:text-danger focus:outline-none focus:ring-2 focus:ring-primary"
                aria-label={`Remove medicine ${idx + 1}`}
              >
                <Trash2 className="h-4 w-4" aria-hidden="true" />
                Remove
              </button>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="sm:col-span-2">
                <FieldWithConfidence
                  fieldKey={`${prefix}.drug_name`}
                  label="Drug name"
                  required
                  placeholder="e.g. Metformin"
                  field={f.drug_name}
                  isActive={activeFieldKey === `${prefix}.drug_name`}
                  inputRef={registerInputRef(`${prefix}.drug_name`)}
                  onFocus={() => onFocusField(`${prefix}.drug_name`)}
                  onChange={(val) => onUpdateField(idx, 'drug_name', val)}
                  onAcceptSuggestion={() =>
                    f.drug_name.suggestion &&
                    onUpdateField(idx, 'drug_name', f.drug_name.suggestion, { clearFlag: true })
                  }
                  onKeepMine={() =>
                    onUpdateField(idx, 'drug_name', f.drug_name.value, { clearFlag: true })
                  }
                />
              </div>

              <FieldWithConfidence
                fieldKey={`${prefix}.strength`}
                label="Dose / Strength"
                required
                placeholder="e.g. 500 mg"
                field={f.strength}
                isActive={activeFieldKey === `${prefix}.strength`}
                inputRef={registerInputRef(`${prefix}.strength`)}
                onFocus={() => onFocusField(`${prefix}.strength`)}
                onChange={(val) => onUpdateField(idx, 'strength', val)}
              />

              <FieldWithConfidence
                fieldKey={`${prefix}.frequency`}
                label="Frequency"
                placeholder="e.g. 1-0-1 or BD"
                field={f.frequency}
                isActive={activeFieldKey === `${prefix}.frequency`}
                inputRef={registerInputRef(`${prefix}.frequency`)}
                onFocus={() => onFocusField(`${prefix}.frequency`)}
                onChange={(val) => onUpdateField(idx, 'frequency', val)}
              />

              <FieldWithConfidence
                fieldKey={`${prefix}.duration`}
                label="Duration"
                placeholder="e.g. 30 days"
                field={f.duration}
                isActive={activeFieldKey === `${prefix}.duration`}
                inputRef={registerInputRef(`${prefix}.duration`)}
                onFocus={() => onFocusField(`${prefix}.duration`)}
                onChange={(val) => onUpdateField(idx, 'duration', val)}
              />

              <FieldWithConfidence
                fieldKey={`${prefix}.timing`}
                label="Timing"
                placeholder="e.g. After food"
                field={f.timing}
                isActive={activeFieldKey === `${prefix}.timing`}
                inputRef={registerInputRef(`${prefix}.timing`)}
                onFocus={() => onFocusField(`${prefix}.timing`)}
                onChange={(val) => onUpdateField(idx, 'timing', val)}
              />
            </div>
          </div>
        );
      })}
    </div>
  );
};
