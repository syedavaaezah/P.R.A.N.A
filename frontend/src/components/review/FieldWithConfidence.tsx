import React from 'react';
import { AlertTriangle, CheckCircle2 } from 'lucide-react';
import type { OcrFieldValue } from './types';

interface FieldWithConfidenceProps {
  fieldKey: string;
  label: string;
  field: OcrFieldValue;
  required?: boolean;
  placeholder?: string;
  isActive?: boolean;
  inputRef?: (el: HTMLInputElement | null) => void;
  onFocus?: () => void;
  onChange: (nextValue: string) => void;
  onAcceptSuggestion?: () => void;
  onKeepMine?: () => void;
}

export const FieldWithConfidence: React.FC<FieldWithConfidenceProps> = ({
  fieldKey,
  label,
  field,
  required = false,
  placeholder = '',
  isActive = false,
  inputRef,
  onFocus,
  onChange,
  onAcceptSuggestion,
  onKeepMine,
}) => {
  const isFlagged = field.flagged;
  const isNotSpecified =
    field.status === 'not_specified' ||
    (!field.value.trim() && field.confidence == null && !field.flagged);
  const pct = field.confidence == null ? null : Math.round(field.confidence * 100);
  const showSuggestion =
    Boolean(field.suggestion) &&
    field.suggestion!.trim().toLowerCase() !== field.value.trim().toLowerCase();

  return (
    <div
      className={`rounded-lg border p-2.5 transition-colors ${
        isFlagged
          ? 'border-warning bg-warning-soft'
          : isNotSpecified
            ? 'border-border bg-bg'
            : 'border-border bg-surface'
      } ${isActive ? 'ring-2 ring-primary' : ''}`}
    >
      <div className="mb-1.5 flex items-center justify-between gap-2">
        <label
          htmlFor={`field-${fieldKey}`}
          className="flex items-center gap-1.5 text-xs font-semibold text-text"
        >
          <span
            className={`inline-block h-2 w-2 rounded-full ${
              isFlagged ? 'bg-warning' : isNotSpecified ? 'bg-muted' : 'bg-success'
            }`}
            aria-hidden="true"
          />
          <span>
            {label}
            {required && <span className="ml-0.5 text-danger">*</span>}
          </span>
        </label>

        {isFlagged ? (
          <span className="inline-flex items-center gap-1 rounded-full bg-warning/15 px-2 py-0.5 text-[11px] font-medium text-warning">
            <AlertTriangle className="h-3 w-3" aria-hidden="true" />
            Check this
          </span>
        ) : isNotSpecified ? (
          <span className="text-[11px] text-muted">Not specified</span>
        ) : (
          <span className="inline-flex items-center gap-1 text-[11px] text-muted">
            <CheckCircle2 className="h-3 w-3 text-success" aria-hidden="true" />
            {pct == null ? 'N/A' : `${pct}%`}
          </span>
        )}
      </div>

      <input
        id={`field-${fieldKey}`}
        ref={inputRef}
        type="text"
        value={field.value}
        placeholder={placeholder}
        onFocus={onFocus}
        onChange={(e) => onChange(e.target.value)}
        className={`min-h-[44px] w-full rounded-lg border px-3 py-2 text-sm text-text focus:outline-none focus:ring-2 focus:ring-primary ${
          isFlagged ? 'border-warning bg-surface' : 'border-border bg-bg'
        }`}
      />

      {field.text && (
        <p className="mt-1 text-xs text-muted">{field.text}</p>
      )}

      {showSuggestion && (
        <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-md border border-warning/40 bg-surface px-2.5 py-1.5 text-xs">
          <span className="text-text">
            Did you mean <strong className="font-semibold">{field.suggestion}</strong>?
          </span>
          <div className="flex items-center gap-1.5">
            {onAcceptSuggestion && (
              <button
                type="button"
                onClick={onAcceptSuggestion}
                className="min-h-[32px] rounded-md bg-primary px-2.5 py-1 text-xs font-medium text-white hover:bg-primary-dark focus:outline-none focus:ring-2 focus:ring-primary"
              >
                Accept
              </button>
            )}
            {onKeepMine && (
              <button
                type="button"
                onClick={onKeepMine}
                className="min-h-[32px] rounded-md border border-border bg-surface px-2.5 py-1 text-xs font-medium text-text hover:bg-bg focus:outline-none focus:ring-2 focus:ring-primary"
              >
                Keep mine
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
