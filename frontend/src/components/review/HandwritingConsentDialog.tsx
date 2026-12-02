import React, { useState } from 'react';
import { X } from 'lucide-react';

interface HandwritingConsentDialogProps {
  open: boolean;
  busy?: boolean;
  onSendAndRead: () => void;
  onEnterManually: () => void;
  onCancel: () => void;
}

export const HandwritingConsentDialog: React.FC<HandwritingConsentDialogProps> = ({
  open,
  busy = false,
  onSendAndRead,
  onEnterManually,
  onCancel,
}) => {
  const [consented, setConsented] = useState(false);

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="hw-consent-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-text/50 p-4"
    >
      <div className="w-full max-w-md rounded-xl border border-border bg-surface p-6 shadow-xl">
        <div className="mb-3 flex items-start justify-between gap-3">
          <h2 id="hw-consent-title" className="text-lg font-semibold text-text">
            Read this handwriting with Google Cloud Vision?
          </h2>
          <button
            type="button"
            onClick={onCancel}
            aria-label="Close dialog"
            className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg text-muted hover:bg-bg focus:outline-none focus:ring-2 focus:ring-primary"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <p className="mb-4 text-sm text-muted">
          To read handwriting, this photo is sent to Google&apos;s Vision service. Printed documents
          never leave PRANA. Only the photo is sent, and PRANA keeps just the fields you confirm.
        </p>

        <label className="mb-5 flex min-h-[44px] cursor-pointer items-center gap-3 rounded-lg border border-border bg-bg px-3 py-2 text-sm text-text">
          <input
            type="checkbox"
            checked={consented}
            onChange={(e) => setConsented(e.target.checked)}
            className="h-4 w-4 rounded border-border text-primary focus:ring-primary"
          />
          <span>I allow this image to be sent</span>
        </label>

        <div className="flex flex-col gap-2 sm:flex-row sm:justify-end">
          <button
            type="button"
            disabled={busy}
            onClick={onCancel}
            className="min-h-[44px] rounded-lg border border-border bg-surface px-4 py-2 text-sm font-medium text-text hover:bg-bg focus:outline-none focus:ring-2 focus:ring-primary"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={onEnterManually}
            className="min-h-[44px] rounded-lg border border-primary bg-surface px-4 py-2 text-sm font-medium text-primary hover:bg-primary-soft focus:outline-none focus:ring-2 focus:ring-primary"
          >
            Enter manually instead
          </button>
          <button
            type="button"
            disabled={!consented || busy}
            onClick={onSendAndRead}
            className="min-h-[44px] rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-white hover:bg-primary-dark disabled:opacity-50 focus:outline-none focus:ring-2 focus:ring-primary"
          >
            {busy ? 'Sending...' : 'Send and read'}
          </button>
        </div>
      </div>
    </div>
  );
};
