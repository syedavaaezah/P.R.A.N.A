/**
 * S9 Emergency QR Settings Page (`/emergency?tab=profile|contacts|qr`).
 * Integrates Profile, Contacts & alerts, QR management, Suggestions, and Responder Preview.
 */

import { useCallback, useEffect, useState } from "react";
import { AlertCircle, RefreshCw, ShieldPlus } from "lucide-react";
import {
  defaultEmergencyApi,
  type EmergencyApiClient,
  type EmergencyContactIn,
  type EmergencyContactOut,
  type EmergencyMedicationItem,
  type EmergencyProfilePayload,
  type EmergencySuggestionItem,
  type GuidanceConditionSummary,
  type QrStatusResponse,
  type TestAlertResponse,
} from "../../api/emergency";
import { EmergencyQrCard } from "../../components/emergency/EmergencyQrCard";
import {
  DEFAULT_TIMEZONE,
  extractPrescriptionMedSuggestions,
  triggerBase64PngDownload,
} from "../../components/emergency/formatters";
import { ContactsAlertsTab } from "./ContactsAlertsTab";
import { EmergencyPreviewModal } from "./EmergencyPreviewModal";
import { PrintCardModal } from "./PrintCardModal";
import { ProfileTab } from "./ProfileTab";
import { QrTab } from "./QrTab";

export type EmergencyTabKey = "profile" | "contacts" | "qr";

export interface EmergencyQrPageProps {
  api?: EmergencyApiClient;
  initialTab?: EmergencyTabKey;
}

function readTabFromUrl(fallback: EmergencyTabKey): EmergencyTabKey {
  if (typeof window === "undefined") return fallback;
  const param = new URLSearchParams(window.location.search).get("tab");
  if (param === "profile" || param === "contacts" || param === "qr") {
    return param;
  }
  return fallback;
}

export function EmergencyQrPage({
  api = defaultEmergencyApi,
  initialTab = "profile",
}: EmergencyQrPageProps) {
  const [activeTab, setActiveTab] = useState<EmergencyTabKey>(() =>
    readTabFromUrl(initialTab),
  );
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [profile, setProfile] = useState<EmergencyProfilePayload | null>(null);
  const [guidanceConditions, setGuidanceConditions] = useState<
    GuidanceConditionSummary[]
  >([]);
  const [prescriptionSuggestions, setPrescriptionSuggestions] = useState<
    EmergencyMedicationItem[]
  >([]);
  const [contacts, setContacts] = useState<EmergencyContactOut[]>([]);
  const [qr, setQr] = useState<QrStatusResponse | null>(null);
  const [suggestions, setSuggestions] = useState<EmergencySuggestionItem[]>([]);
  const [timezone, setTimezone] = useState<string>(DEFAULT_TIMEZONE);

  // Action states
  const [savingProfile, setSavingProfile] = useState(false);
  const [saveProfileError, setSaveProfileError] = useState<string | null>(null);
  const [saveProfileSuccess, setSaveProfileSuccess] = useState<string | null>(
    null,
  );
  const [togglingNotify, setTogglingNotify] = useState(false);

  const [suggestionActingId, setSuggestionActingId] = useState<string | null>(
    null,
  );
  const [suggestionError, setSuggestionError] = useState<string | null>(null);

  const [generatingQr, setGeneratingQr] = useState(false);
  const [downloadingQr, setDownloadingQr] = useState(false);
  const [rotatingQr, setRotatingQr] = useState(false);
  const [qrError, setQrError] = useState<string | null>(null);

  const [sendingTestAlert, setSendingTestAlert] = useState(false);
  const [testAlertResult, setTestAlertResult] =
    useState<TestAlertResponse | null>(null);
  const [testAlertError, setTestAlertError] = useState<string | null>(null);

  const [previewOpen, setPreviewOpen] = useState(false);
  const [printOpen, setPrintOpen] = useState(false);

  const selectTab = (tab: EmergencyTabKey) => {
    setActiveTab(tab);
    if (typeof window !== "undefined") {
      const url = new URL(window.location.href);
      url.searchParams.set("tab", tab);
      window.history.replaceState(null, "", url.toString());
    }
  };

  const loadAll = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const [
        profileRes,
        guidanceRes,
        contactsRes,
        qrRes,
        suggestionsRes,
        recordsRes,
        settingsRes,
      ] = await Promise.allSettled([
        api.getEmergencyProfile(),
        api.listGuidanceConditions(),
        api.listEmergencyContacts(),
        api.getEmergencyQr(false),
        api.listEmergencySuggestions(),
        api.listConfirmedPrescriptionRecords(),
        api.getUserSettings(),
      ]);

      // Core emergency endpoints determine page readiness
      if (profileRes.status === "rejected") throw profileRes.reason;
      if (guidanceRes.status === "rejected") throw guidanceRes.reason;
      if (contactsRes.status === "rejected") throw contactsRes.reason;
      if (qrRes.status === "rejected") throw qrRes.reason;

      setProfile(profileRes.value);
      setGuidanceConditions(guidanceRes.value);
      setContacts(contactsRes.value);
      setQr(qrRes.value);

      if (suggestionsRes.status === "fulfilled") {
        setSuggestions(suggestionsRes.value);
      }
      if (recordsRes.status === "fulfilled") {
        setPrescriptionSuggestions(
          extractPrescriptionMedSuggestions(recordsRes.value.items),
        );
      }
      if (settingsRes.status === "fulfilled" && settingsRes.value.timezone) {
        setTimezone(settingsRes.value.timezone);
      }
    } catch (err) {
      setLoadError(
        err instanceof Error
          ? err.message
          : "Unable to load your emergency settings.",
      );
    } finally {
      setLoading(false);
    }
  }, [api]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleSaveProfile = async (payload: EmergencyProfilePayload) => {
    setSavingProfile(true);
    setSaveProfileError(null);
    setSaveProfileSuccess(null);
    try {
      const saved = await api.upsertEmergencyProfile(payload);
      setProfile(saved);
      setSaveProfileSuccess("Emergency profile saved.");
    } catch (err) {
      setSaveProfileError(
        err instanceof Error ? err.message : "Could not save profile.",
      );
    } finally {
      setSavingProfile(false);
    }
  };

  const handleToggleNotify = async (nextValue: boolean) => {
    setTogglingNotify(true);
    try {
      const base: EmergencyProfilePayload = profile ?? {
        blood_group: "unknown",
        allergies: [],
        conditions: [],
        headline_condition_key: null,
        critical_medications: [],
        notes: "",
        notify_on_scan: nextValue,
      };
      const saved = await api.upsertEmergencyProfile({
        ...base,
        notify_on_scan: nextValue,
      });
      setProfile(saved);
    } finally {
      setTogglingNotify(false);
    }
  };

  const handleCreateContact = async (payload: EmergencyContactIn) => {
    const created = await api.createEmergencyContact(payload);
    setContacts((prev) =>
      [...prev, created].sort((a, b) => a.position - b.position),
    );
  };

  const handleUpdateContact = async (
    contactId: string,
    payload: EmergencyContactIn,
  ) => {
    const updated = await api.updateEmergencyContact(contactId, payload);
    setContacts((prev) =>
      prev
        .map((c) => (c.id === contactId ? updated : c))
        .sort((a, b) => a.position - b.position),
    );
  };

  const handleDeleteContact = async (contactId: string) => {
    await api.deleteEmergencyContact(contactId);
    setContacts((prev) => prev.filter((c) => c.id !== contactId));
  };

  const handleGenerateQr = async () => {
    setGeneratingQr(true);
    setQrError(null);
    try {
      const created = await api.createEmergencyQr();
      setQr(created);
    } catch (err) {
      setQrError(
        err instanceof Error ? err.message : "Could not generate QR code.",
      );
    } finally {
      setGeneratingQr(false);
    }
  };

  const handleDownloadQr = async () => {
    setDownloadingQr(true);
    setQrError(null);
    try {
      const fresh = await api.getEmergencyQr(true);
      if (fresh) {
        setQr(fresh);
        triggerBase64PngDownload(fresh.qr_png_base64);
      }
    } catch (err) {
      setQrError(
        err instanceof Error ? err.message : "Could not download QR PNG.",
      );
    } finally {
      setDownloadingQr(false);
    }
  };

  const handleRotateQr = async () => {
    setRotatingQr(true);
    setQrError(null);
    try {
      await api.rotateEmergencyQr();
      const refreshed = await api.getEmergencyQr(false);
      setQr(refreshed);
    } catch (err) {
      setQrError(
        err instanceof Error ? err.message : "Could not rotate QR code.",
      );
    } finally {
      setRotatingQr(false);
    }
  };

  const handleSendTestAlert = async () => {
    setSendingTestAlert(true);
    setTestAlertError(null);
    setTestAlertResult(null);
    try {
      const res = await api.sendTestAlert();
      setTestAlertResult(res);
    } catch (err) {
      setTestAlertError(
        err instanceof Error ? err.message : "Failed to send test alert.",
      );
    } finally {
      setSendingTestAlert(false);
    }
  };

  const handleApproveSuggestion = async (id: string) => {
    setSuggestionActingId(id);
    setSuggestionError(null);
    try {
      await api.approveEmergencySuggestion(id);
      setSuggestions((prev) => prev.filter((s) => s.id !== id));
      const refreshedProfile = await api.getEmergencyProfile();
      setProfile(refreshedProfile);
    } catch (err) {
      setSuggestionError(
        err instanceof Error ? err.message : "Failed to approve suggestion.",
      );
    } finally {
      setSuggestionActingId(null);
    }
  };

  const handleDismissSuggestion = async (id: string) => {
    setSuggestionActingId(id);
    setSuggestionError(null);
    try {
      await api.dismissEmergencySuggestion(id);
      setSuggestions((prev) => prev.filter((s) => s.id !== id));
    } catch (err) {
      setSuggestionError(
        err instanceof Error ? err.message : "Failed to dismiss suggestion.",
      );
    } finally {
      setSuggestionActingId(null);
    }
  };

  return (
    <div className="mx-auto w-full max-w-[1100px] space-y-6 p-4 sm:p-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <ShieldPlus className="h-6 w-6 text-primary" aria-hidden="true" />
            <h1 className="text-[28px] font-bold leading-tight text-text">
              Emergency QR
            </h1>
          </div>
          <p className="mt-1 text-sm text-muted">
            Configure what responders see when they scan your emergency QR and
            who gets notified.
          </p>
        </div>
      </header>

      {loadError && (
        <div
          role="alert"
          className="rounded-xl border border-danger/30 bg-danger-soft p-5 text-sm text-danger"
        >
          <div className="flex items-start gap-2.5">
            <AlertCircle className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
            <div>
              <p className="font-semibold">Failed to load Emergency QR settings</p>
              <p className="mt-1 text-xs">{loadError}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void loadAll()}
            className="mt-3 inline-flex min-h-[44px] items-center gap-1.5 rounded-lg bg-surface px-4 py-2 text-xs font-semibold text-text hover:bg-bg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          >
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
            Retry
          </button>
        </div>
      )}

      {qrError && (
        <div
          role="alert"
          className="flex items-center gap-2 rounded-xl border border-danger/30 bg-danger-soft px-4 py-3 text-sm text-danger"
        >
          <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{qrError}</span>
        </div>
      )}

      {/* Tabs */}
      <div
        role="tablist"
        aria-label="Emergency QR sections"
        className="flex flex-wrap gap-2 border-b border-border pb-2"
      >
        {(
          [
            { key: "profile", label: "Profile" },
            { key: "contacts", label: "Contacts & alerts" },
            { key: "qr", label: "QR" },
          ] as const
        ).map((tab) => {
          const selected = activeTab === tab.key;
          return (
            <button
              key={tab.key}
              type="button"
              role="tab"
              aria-selected={selected}
              onClick={() => selectTab(tab.key)}
              className={`min-h-[44px] rounded-lg px-4 py-2 text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
                selected
                  ? "bg-primary-soft text-primary"
                  : "text-muted hover:bg-bg hover:text-text"
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* Main 2-column desktop layout: active tab on left, persistent QR card on right */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="lg:col-span-8">
          {loading ? (
            <div className="space-y-4 rounded-xl border border-border bg-surface p-6">
              <div className="h-6 w-48 animate-pulse rounded bg-border" />
              <div className="h-11 w-full animate-pulse rounded-lg bg-border" />
              <div className="h-24 w-full animate-pulse rounded-lg bg-border" />
              <div className="h-24 w-full animate-pulse rounded-lg bg-border" />
            </div>
          ) : (
            <div role="tabpanel">
              {activeTab === "profile" && (
                <ProfileTab
                  profile={profile}
                  guidanceConditions={guidanceConditions}
                  prescriptionSuggestions={prescriptionSuggestions}
                  suggestions={suggestions}
                  suggestionActingId={suggestionActingId}
                  suggestionError={suggestionError}
                  saving={savingProfile}
                  saveError={saveProfileError}
                  saveSuccess={saveProfileSuccess}
                  onSaveProfile={handleSaveProfile}
                  onApproveSuggestion={(id) => void handleApproveSuggestion(id)}
                  onDismissSuggestion={(id) => void handleDismissSuggestion(id)}
                  onOpenPreview={() => setPreviewOpen(true)}
                />
              )}

              {activeTab === "contacts" && (
                <ContactsAlertsTab
                  contacts={contacts}
                  notifyOnScan={profile?.notify_on_scan ?? true}
                  togglingNotify={togglingNotify}
                  sendingTestAlert={sendingTestAlert}
                  testAlertResult={testAlertResult}
                  testAlertError={testAlertError}
                  onToggleNotify={handleToggleNotify}
                  onCreateContact={handleCreateContact}
                  onUpdateContact={handleUpdateContact}
                  onDeleteContact={handleDeleteContact}
                  onSendTestAlert={handleSendTestAlert}
                />
              )}

              {activeTab === "qr" && (
                <QrTab
                  qr={qr}
                  generating={generatingQr}
                  downloading={downloadingQr}
                  rotating={rotatingQr}
                  timezone={timezone}
                  onGenerate={() => void handleGenerateQr()}
                  onDownload={() => void handleDownloadQr()}
                  onPrintCard={() => setPrintOpen(true)}
                  onRotate={handleRotateQr}
                />
              )}
            </div>
          )}
        </div>

        <div className="lg:col-span-4">
          <div className="lg:sticky lg:top-6">
            <EmergencyQrCard
              qr={qr}
              loading={loading}
              generating={generatingQr}
              downloading={downloadingQr}
              timezone={timezone}
              onGenerate={() => void handleGenerateQr()}
              onDownload={() => void handleDownloadQr()}
              onPrintCard={() => setPrintOpen(true)}
            />
          </div>
        </div>
      </div>

      <EmergencyPreviewModal
        open={previewOpen}
        api={api}
        timezone={timezone}
        onClose={() => setPreviewOpen(false)}
      />

      <PrintCardModal
        open={printOpen}
        qr={qr}
        profile={profile}
        onClose={() => setPrintOpen(false)}
      />
    </div>
  );
}
