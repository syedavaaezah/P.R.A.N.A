import type {
  EmergencyApiClient,
  EmergencyContactIn,
  EmergencyContactOut,
  EmergencyProfilePayload,
  EmergencySuggestionItem,
  GuidanceConditionSummary,
  PublicEmergencyResponse,
  QrStatusResponse,
  ScanAlertResponse,
  SuggestionActionResponse,
  TestAlertResponse,
} from "./api/emergency";

// Small synthetic PNG placeholder (valid 1x1 PNG; real backend generates scannable QR PNG)
const DEMO_QR_PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAIAAAAlC+aJAAAAB3RJTUUH6gMDAwAAC" +
  "AAAAElEQVR42u3PMQEAAAwCoNm/9HI83BLk2gQAAAAAAAAAAAAAAAAAAACAfQMK" +
  "AAABH8P92QAAAABJRU5ErkJggg==";

const GUIDANCE_CATALOG: GuidanceConditionSummary[] = [
  {
    key: "epilepsy",
    display_name: "Epilepsy / seizures",
    headline: "May have a seizure without warning. Tell emergency services.",
    available: true,
  },
  {
    key: "diabetes",
    display_name: "Diabetes (low blood sugar)",
    headline: "Has diabetes. May be confused or unresponsive from low blood sugar.",
    available: true,
  },
  {
    key: "asthma",
    display_name: "Asthma",
    headline: "Has asthma. May need their reliever inhaler urgently.",
    available: true,
  },
  {
    key: "severe_allergy",
    display_name: "Severe allergy (anaphylaxis)",
    headline: "Severe allergy risk. Check for adrenaline auto-injector.",
    available: true,
  },
];

export function createDemoEmergencyApiD(): EmergencyApiClient {
  let profile: EmergencyProfilePayload = {
    blood_group: "A+",
    allergies: ["Penicillin", "Shellfish"],
    conditions: [{ label: "Epilepsy", guidance_key: "epilepsy" }],
    headline_condition_key: "epilepsy",
    critical_medications: [
      { name: "Levetiracetam", dose: "500 mg" },
      { name: "Clobazam", dose: "10 mg (rescue)" },
    ],
    notes: "If seizure lasts >5 minutes, call 108 immediately.",
    notify_on_scan: true,
    profile_updated_at: "2026-12-01T10:00:00Z",
  };

  let contacts: EmergencyContactOut[] = [
    {
      id: "demo-c1",
      name: "Suresh Kulkarni",
      relation: "Father",
      email: "demo.suresh@example.com",
      phone: "+91 90000 00001",
      telegram_chat_id: null,
      position: 1,
    },
    {
      id: "demo-c2",
      name: "Lakshmi Kulkarni",
      relation: "Mother",
      email: "demo.lakshmi@example.com",
      phone: "+91 90000 00002",
      telegram_chat_id: null,
      position: 2,
    },
  ];

  let qrToken = "demo-neha-epilepsy-token";
  let qr: QrStatusResponse = {
    active: true,
    created_at: "2026-11-15T09:00:00Z",
    last_scanned_at: "2026-12-01T08:30:00Z",
    scan_count: 2,
    url: `${window.location.origin}/preview-d.html?view=public&token=${qrToken}`,
    qr_png_base64: DEMO_QR_PNG_BASE64,
  };

  let suggestions: EmergencySuggestionItem[] = [
    {
      id: "sug-1",
      kind: "add_medication",
      payload: { name: "Folic Acid", dose: "5 mg" },
      reason: "Confirmed in prescription on 2026-11-28",
      created_at: "2026-11-28T11:00:00Z",
    },
    {
      id: "sug-2",
      kind: "add_condition",
      payload: { label: "Migraine", guidance_key: null },
      reason: "Suggested from recent neurology notes",
      created_at: "2026-11-29T14:00:00Z",
    },
  ];

  const buildPublicPayload = (): PublicEmergencyResponse => {
    const headlineMeta = GUIDANCE_CATALOG.find(
      (g) => g.key === profile.headline_condition_key,
    );
    return {
      first_name: "Neha",
      surname_initial: "K",
      age: 26,
      blood_group: profile.blood_group,
      blood_group_note: "Patient-reported. Not for transfusion decisions.",
      headline: headlineMeta
        ? {
            key: headlineMeta.key,
            title: headlineMeta.display_name.toUpperCase(),
            text: headlineMeta.headline,
          }
        : null,
      allergies: profile.allergies,
      conditions: profile.conditions,
      medications: profile.critical_medications,
      guidance: profile.conditions
        .filter((c) => c.guidance_key)
        .map((c) => ({
          key: c.guidance_key!,
          display_name: "Epilepsy / seizures",
          look_for: "Shaking, stiffening, or staring and not responding.",
          do: [
            "Clear hard objects away",
            "Cushion their head",
            "Note the start time",
            "Turn them on their side when the shaking stops",
          ],
          dont: [
            "Hold them down",
            "Put anything in their mouth",
            "Give food or drink until they are fully awake",
          ],
          call_108_if: [
            "It lasts more than 5 minutes",
            "Another starts before they wake",
            "They are hurt or struggle to breathe",
          ],
          reviewed: false,
        })),
      contacts: contacts.map((c) => ({
        name: c.name,
        relation: c.relation,
        phone: c.phone || "",
      })),
      notes: profile.notes,
      emergency_numbers: { general: "112", ambulance: "108" },
      updated_at: profile.profile_updated_at || new Date().toISOString(),
      entered_by: "patient",
    };
  };

  return {
    async listGuidanceConditions() {
      return GUIDANCE_CATALOG;
    },
    async getEmergencyProfile() {
      return { ...profile };
    },
    async upsertEmergencyProfile(payload: EmergencyProfilePayload) {
      profile = { ...payload, profile_updated_at: new Date().toISOString() };
      return { ...profile };
    },
    async getEmergencyPreview() {
      return buildPublicPayload();
    },
    async listEmergencyContacts() {
      return [...contacts];
    },
    async createEmergencyContact(payload: EmergencyContactIn) {
      const created: EmergencyContactOut = {
        ...payload,
        id: `demo-c-${Date.now()}`,
      };
      contacts = [...contacts, created];
      return created;
    },
    async updateEmergencyContact(contactId: string, payload: EmergencyContactIn) {
      contacts = contacts.map((c) =>
        c.id === contactId ? { ...payload, id: contactId } : c,
      );
      return { ...payload, id: contactId };
    },
    async deleteEmergencyContact(contactId: string) {
      contacts = contacts.filter((c) => c.id !== contactId);
    },
    async getEmergencyQr() {
      return { ...qr };
    },
    async createEmergencyQr() {
      return { ...qr };
    },
    async rotateEmergencyQr() {
      qrToken = `demo-rotated-${Math.random().toString(36).slice(2, 8)}`;
      qr = {
        ...qr,
        url: `${window.location.origin}/preview-d.html?view=public&token=${qrToken}`,
      };
      return { url: qr.url, qr_png_base64: qr.qr_png_base64 };
    },
    async sendTestAlert(): Promise<TestAlertResponse> {
      return {
        alert_event_id: `demo-test-${Date.now()}`,
        status: contacts.length > 0 ? "sent" : "no_contacts",
        contact_count: contacts.length,
      };
    },
    async listEmergencySuggestions() {
      return [...suggestions];
    },
    async approveEmergencySuggestion(id: string): Promise<SuggestionActionResponse> {
      const target = suggestions.find((s) => s.id === id);
      if (target?.kind === "add_medication") {
        const p = target.payload as { name: string; dose: string };
        profile = {
          ...profile,
          critical_medications: [...profile.critical_medications, p],
        };
      }
      suggestions = suggestions.filter((s) => s.id !== id);
      return { id, status: "approved" };
    },
    async dismissEmergencySuggestion(id: string): Promise<SuggestionActionResponse> {
      suggestions = suggestions.filter((s) => s.id !== id);
      return { id, status: "dismissed" };
    },
    async listConfirmedPrescriptionRecords() {
      return { items: [], total: 0, page: 1, page_size: 100 };
    },
    async getUserSettings() {
      return { timezone: "Asia/Kolkata" };
    },
    async getPublicEmergency(token: string) {
      if (token === "invalid") {
        throw new Error("Not found");
      }
      return buildPublicPayload();
    },
    async triggerEmergencyScan(): Promise<ScanAlertResponse> {
      return {
        alert_event_id: `demo-scan-${Date.now()}`,
        status: profile.notify_on_scan
          ? contacts.length > 0
            ? "sent"
            : "no_contacts"
          : "disabled",
        notified_at: new Date().toISOString(),
        contact_count: contacts.length,
      };
    },
    async retryEmergencyAlert(): Promise<ScanAlertResponse> {
      return {
        alert_event_id: `demo-retry-${Date.now()}`,
        status: "sent",
        notified_at: new Date().toISOString(),
        contact_count: contacts.length,
      };
    },
  };
}
