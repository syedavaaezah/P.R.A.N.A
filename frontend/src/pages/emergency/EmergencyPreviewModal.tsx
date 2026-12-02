/**
 * Modal rendering S12 "Preview what responders see" using GET /api/emergency/preview.
 */

import { useCallback, useEffect, useState } from "react";
import { AlertCircle, Eye, RefreshCw, X } from "lucide-react";
import type {
  EmergencyApiClient,
  PublicEmergencyResponse,
} from "../../api/emergency";
import { EmergencyView } from "../../components/emergency/EmergencyView";

export interface EmergencyPreviewModalProps {
  open: boolean;
  api: EmergencyApiClient;
  timezone?: string;
  onClose: () => void;
}

export function EmergencyPreviewModal({
  open,
  api,
  timezone,
  onClose,
}: EmergencyPreviewModalProps) {
  const [data, setData] = useState<PublicEmergencyResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadPreview = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const response = await api.getEmergencyPreview();
      setData(response);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Unable to load responder preview.",
      );
    } finally {
      setLoading(false);
    }
  }, [api]);

  useEffect(() => {
    if (!open) return;
    void loadPreview();
  }, [open, loadPreview]);

  useEffect(() => {
    if (!open) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-text/60 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="preview-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex max-h-[90vh] w-full max-w-[460px] flex-col overflow-hidden rounded-xl border border-border bg-surface shadow-2xl">
        <div className="flex items-center justify-between border-b border-border px-4 py-3">
          <div className="flex items-center gap-2">
            <Eye className="h-4 w-4 text-primary" aria-hidden="true" />
            <h2
              id="preview-modal-title"
              className="text-sm font-semibold text-text"
            >
              Responder Preview (Saved Profile)
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close responder preview"
            className="inline-flex h-11 w-11 items-center justify-center rounded-lg text-muted hover:bg-bg hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto bg-bg">
          {loading && (
            <div className="space-y-3 p-4">
              <div className="h-11 animate-pulse rounded-lg bg-border" />
              <div className="h-20 animate-pulse rounded-xl bg-border" />
              <div className="h-24 animate-pulse rounded-xl bg-border" />
            </div>
          )}

          {!loading && error && (
            <div className="m-4 rounded-xl border border-danger/30 bg-danger-soft p-4 text-sm text-danger">
              <div className="flex items-start gap-2">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <div>
                  <p className="font-semibold">Could not load preview</p>
                  <p className="mt-1 text-xs">{error}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => void loadPreview()}
                className="mt-3 inline-flex min-h-[44px] items-center gap-1.5 rounded-lg bg-surface px-3 py-2 text-xs font-semibold text-text hover:bg-bg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
              >
                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                Retry
              </button>
            </div>
          )}

          {!loading && !error && data && (
            <EmergencyView profile={data} isPreview timezone={timezone} />
          )}
        </div>
      </div>
    </div>
  );
}
