/**
 * S12 Public Emergency Page (`/e/:token`, unauthenticated, mobile-first).
 * - Immediately loads GET /api/public/emergency/{token}
 * - Fires POST /api/public/emergency/{token}/scan once per load
 * - Opens EmergencyBottomSheet with sending / sent / cooldown / failed / no_contacts / disabled
 * - Supports Try sending the alert again via POST /api/public/emergency/{token}/retry-alert
 * - Never includes GPS/location tracking, sex/gender, devices, or directives.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { AlertCircle, Phone, RefreshCw, ShieldAlert } from "lucide-react";
import {
  ApiError,
  defaultEmergencyApi,
  type EmergencyApiClient,
  type PublicEmergencyResponse,
} from "../../api/emergency";
import {
  EmergencyBottomSheet,
  type BottomSheetAlertState,
} from "../../components/emergency/EmergencyBottomSheet";
import { EmergencyView } from "../../components/emergency/EmergencyView";

export interface PublicEmergencyPageProps {
  token?: string;
  api?: EmergencyApiClient;
}

function resolveTokenFromPath(propToken?: string): string {
  if (propToken && propToken.trim()) return propToken.trim();
  if (typeof window === "undefined") return "";
  const match = window.location.pathname.match(/\/e\/([^/]+)/);
  return match ? decodeURIComponent(match[1]) : "";
}

export function PublicEmergencyPage({
  token: propToken,
  api = defaultEmergencyApi,
}: PublicEmergencyPageProps) {
  const token = resolveTokenFromPath(propToken);

  const [profile, setProfile] = useState<PublicEmergencyResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [alertState, setAlertState] = useState<BottomSheetAlertState>({
    kind: "sending",
  });
  const [sheetOpen, setSheetOpen] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [retryError, setRetryError] = useState<string | null>(null);

  // Guard against React StrictMode double-invocation so /scan fires once per token load.
  const scanTriggeredForTokenRef = useRef<string | null>(null);

  const triggerScanAlert = useCallback(
    async (activeToken: string) => {
      setAlertState({ kind: "sending" });
      setSheetOpen(true);
      setRetryError(null);
      try {
        const res = await api.triggerEmergencyScan(activeToken);
        setAlertState({ kind: "result", data: res });
      } catch (err) {
        setAlertState({
          kind: "error",
          message:
            err instanceof Error
              ? err.message
              : "Could not alert family contacts.",
        });
      }
    },
    [api],
  );

  const loadEmergencyProfile = useCallback(async () => {
    if (!token) {
      setNotFound(true);
      setLoading(false);
      return;
    }

    setLoading(true);
    setNotFound(false);
    setLoadError(null);

    try {
      const data = await api.getPublicEmergency(token);
      setProfile(data);
      setLoading(false);

      if (scanTriggeredForTokenRef.current !== token) {
        scanTriggeredForTokenRef.current = token;
        void triggerScanAlert(token);
      }
    } catch (err) {
      setLoading(false);
      if (err instanceof ApiError && err.status === 404) {
        setNotFound(true);
      } else {
        setLoadError(
          err instanceof Error
            ? err.message
            : "Unable to load emergency profile.",
        );
      }
    }
  }, [api, token, triggerScanAlert]);

  useEffect(() => {
    void loadEmergencyProfile();
  }, [loadEmergencyProfile]);

  const handleRetryAlert = async () => {
    if (!token) return;
    setRetrying(true);
    setRetryError(null);
    try {
      const res = await api.retryEmergencyAlert(token);
      setAlertState({ kind: "result", data: res });
    } catch (err) {
      setRetryError(
        err instanceof Error
          ? err.message
          : "Unable to resend alert right now.",
      );
    } finally {
      setRetrying(false);
    }
  };

  if (loading) {
    return (
      <main className="mx-auto min-h-screen max-w-[480px] space-y-3 bg-bg p-4">
        <div className="grid grid-cols-2 gap-3">
          <div className="h-11 animate-pulse rounded-lg bg-border" />
          <div className="h-11 animate-pulse rounded-lg bg-border" />
        </div>
        <div className="h-20 animate-pulse rounded-xl bg-border" />
        <div className="h-20 animate-pulse rounded-xl bg-border" />
        <div className="h-44 animate-pulse rounded-xl bg-border" />
      </main>
    );
  }

  if (notFound) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-bg p-4">
        <div className="w-full max-w-md rounded-xl border border-border bg-surface p-6 text-center shadow-sm">
          <ShieldAlert
            className="mx-auto h-10 w-10 text-muted"
            aria-hidden="true"
          />
          <h1 className="mt-3 text-xl font-bold text-text">
            This link is no longer valid
          </h1>
          <p className="mt-2 text-sm text-muted">
            If someone needs urgent medical help right now, call emergency
            services immediately.
          </p>
          <div className="mt-5 grid grid-cols-2 gap-3">
            <a
              href="tel:108"
              className="flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg bg-danger px-4 py-2.5 text-sm font-semibold text-white hover:bg-danger/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            >
              <Phone className="h-4 w-4" aria-hidden="true" />
              Call 108
            </a>
            <a
              href="tel:112"
              className="flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg bg-navy px-4 py-2.5 text-sm font-semibold text-white hover:bg-navy/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            >
              <Phone className="h-4 w-4" aria-hidden="true" />
              Call 112
            </a>
          </div>
        </div>
      </main>
    );
  }

  if (loadError || !profile) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-bg p-4">
        <div className="w-full max-w-md rounded-xl border border-danger/30 bg-surface p-6 text-center shadow-sm">
          <AlertCircle
            className="mx-auto h-10 w-10 text-danger"
            aria-hidden="true"
          />
          <h1 className="mt-3 text-lg font-bold text-text">
            Could not load emergency profile
          </h1>
          <p className="mt-1 text-sm text-muted">
            {loadError || "Network error occurred."}
          </p>
          <div className="mt-4 flex flex-col gap-2.5">
            <button
              type="button"
              onClick={() => void loadEmergencyProfile()}
              className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-white hover:bg-primary-dark focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            >
              <RefreshCw className="h-4 w-4" aria-hidden="true" />
              Try again
            </button>
            <div className="grid grid-cols-2 gap-2.5">
              <a
                href="tel:108"
                className="flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg bg-danger px-3 py-2 text-sm font-semibold text-white"
              >
                <Phone className="h-4 w-4" aria-hidden="true" />
                Call 108
              </a>
              <a
                href="tel:112"
                className="flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg bg-navy px-3 py-2 text-sm font-semibold text-white"
              >
                <Phone className="h-4 w-4" aria-hidden="true" />
                Call 112
              </a>
            </div>
          </div>
        </div>
      </main>
    );
  }

  const ambulance = profile.emergency_numbers?.ambulance || "108";
  const general = profile.emergency_numbers?.general || "112";

  return (
    <main className="min-h-screen bg-bg">
      <EmergencyView
        profile={profile}
        alertState={alertState}
        onOpenAlertSheet={() => setSheetOpen(true)}
      />

      <EmergencyBottomSheet
        open={sheetOpen}
        alertState={alertState}
        contacts={profile.contacts}
        ambulanceNumber={ambulance}
        generalNumber={general}
        retrying={retrying}
        retryError={retryError}
        onRetryAlert={() => void handleRetryAlert()}
        onDismiss={() => setSheetOpen(false)}
      />
    </main>
  );
}
