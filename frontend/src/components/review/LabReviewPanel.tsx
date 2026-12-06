import React from 'react';
import { AlertTriangle, Trash2 } from 'lucide-react';
import type { LabFlag, OcrLabItem } from './types';

interface LabReviewPanelProps {
  labItems: OcrLabItem[];
  activeFieldKey: string | null;
  registerInputRef: (key: string) => (el: HTMLInputElement | null) => void;
  onFocusField: (key: string) => void;
  onUpdateCell: (
    rowIndex: number,
    col: 'test_name' | 'value' | 'unit' | 'ref_range',
    nextValue: string,
  ) => void;
  onUpdateFlag: (rowIndex: number, nextFlag: LabFlag) => void;
  onRemoveRow: (rowIndex: number) => void;
}

const FLAG_OPTIONS: LabFlag[] = ['normal', 'low', 'high', 'critical', 'unknown'];

export const LabReviewPanel: React.FC<LabReviewPanelProps> = ({
  labItems,
  activeFieldKey,
  registerInputRef,
  onFocusField,
  onUpdateCell,
  onUpdateFlag,
  onRemoveRow,
}) => {
  if (labItems.length === 0) {
    return (
      <div className="rounded-xl border border-border bg-surface p-6 text-center text-sm text-muted">
        No lab tests extracted yet. Use <strong>Add item manually</strong> below to add a test row.
      </div>
    );
  }

  return (
    <div className="overflow-x-auto rounded-xl border border-border bg-surface shadow-sm">
      <table className="w-full border-collapse text-left text-sm">
        <thead className="border-b border-border bg-bg text-xs font-semibold text-muted">
          <tr>
            <th className="px-3 py-2.5">Test *</th>
            <th className="px-3 py-2.5">Result *</th>
            <th className="px-3 py-2.5">Unit</th>
            <th className="px-3 py-2.5">Reference range</th>
            <th className="px-3 py-2.5">Status</th>
            <th className="px-2 py-2.5" aria-label="Actions" />
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {labItems.map((row, idx) => {
            const renderInput = (
              col: 'test_name' | 'value' | 'unit' | 'ref_range',
              placeholder: string,
              ariaLabel: string,
            ) => {
              const key = `lab.${idx}.${col}`;
              const field = row[col];
              const flagged = field.flagged;
              return (
                <div className="space-y-1">
                  <div className="relative flex items-center">
                    <input
                      ref={registerInputRef(key)}
                      type="text"
                      value={field.value}
                      placeholder={placeholder}
                      aria-label={ariaLabel}
                      onFocus={() => onFocusField(key)}
                      onChange={(e) => onUpdateCell(idx, col, e.target.value)}
                      className={`min-h-[44px] w-full rounded-lg border px-2.5 py-1.5 text-sm text-text focus:outline-none focus:ring-2 focus:ring-primary ${
                        flagged
                          ? 'border-warning bg-warning-soft'
                          : 'border-border bg-bg'
                      } ${activeFieldKey === key ? 'ring-2 ring-primary' : ''}`}
                    />
                  </div>
                  {flagged && (
                    <span className="inline-flex items-center gap-1 text-[11px] font-medium text-warning">
                      <AlertTriangle className="h-3 w-3" aria-hidden="true" />
                      Check this
                    </span>
                  )}
                  {field.text === 'default range' && (
                    <span className="block text-[11px] text-muted">default range</span>
                  )}
                </div>
              );
            };

            return (
              <tr key={row.item_id} className="align-top">
                <td className="p-2 min-w-[160px]">
                  {renderInput('test_name', 'Haemoglobin', `Test name row ${idx + 1}`)}
                </td>
                <td className="p-2 min-w-[100px]">
                  {renderInput('value', '13.5', `Result value row ${idx + 1}`)}
                </td>
                <td className="p-2 min-w-[90px]">
                  {renderInput('unit', 'g/dL', `Unit row ${idx + 1}`)}
                </td>
                <td className="p-2 min-w-[120px]">
                  {renderInput('ref_range', '12.0-17.0', `Reference range row ${idx + 1}`)}
                </td>
                <td className="p-2 min-w-[115px]">
                  <select
                    value={row.flag || 'unknown'}
                    onChange={(e) => onUpdateFlag(idx, e.target.value as LabFlag)}
                    aria-label={`Status row ${idx + 1}`}
                    className="min-h-[44px] w-full rounded-lg border border-border bg-bg px-2 py-1.5 text-sm text-text focus:outline-none focus:ring-2 focus:ring-primary"
                  >
                    {FLAG_OPTIONS.map((opt) => (
                      <option key={opt} value={opt}>
                        {opt.charAt(0).toUpperCase() + opt.slice(1)}
                      </option>
                    ))}
                  </select>
                </td>
                <td className="p-2">
                  <button
                    type="button"
                    onClick={() => onRemoveRow(idx)}
                    aria-label={`Remove lab row ${idx + 1}`}
                    className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg text-muted hover:bg-danger-soft hover:text-danger focus:outline-none focus:ring-2 focus:ring-primary"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
};
