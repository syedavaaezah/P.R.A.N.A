/**
 * Typed Emergency API client aligned with docs/openapi.json and spec/04_API.md.
 *
 * Designed to plug into Member C's auth/fetch layer via EmergencyApiClientOptions
 * while also working standalone against /api with HttpOnly refresh retry on 401.
 */

export type BloodGroup =
  | "A+"
  | "A-"
  | "B+"
  | "B-"
  | "AB+"
  | "AB-"
  | "O+"
  | "O-"
  | "unknown";

export const BLOOD_GROUPS: readonly BloodGroup[] = [
  "A+",
  "A-",
  "B+",
  "B-",
  "AB+",
  "AB-",
  "O+",
  "O-",
  "unknown",
] as const;

export interface EmergencyConditionItem {
  label: string;
  guidance_key: string | null;
}

export interface EmergencyMedicationItem {
  name: string;
  dose: string;
}

export interface GuidanceConditionSummary {
  key: string;
  display_name: string;
  headline: string;
  available: boolean;
}

export interface EmergencyProfilePayload {
  blood_group: BloodGroup;
  allergies: string[];
  conditions: EmergencyConditionItem[];
  headline_condition_key: string | null;
  critical_medications: EmergencyMedicationItem[];
  notes: string;
  notify_on_scan: boolean;
  profile_updated_at?: string | null;
}

export interface EmergencyContactIn {
  name: string;
  relation: string;
  email: string;
  phone: string | null;
  telegram_chat_id: string | null;
  position: number;
}

export interface EmergencyContactOut extends EmergencyContactIn {
  id: string;
}

export interface QrStatusResponse {
  active: boolean;
  created_at: string;
  last_scanned_at: string | null;
  scan_count: number;
  url: string;
  qr_png_base64: string;
}

export interface QrRotateResponse {
  url: string;
  qr_png_base64: string;
}

export interface TestAlertResponse {
  alert_event_id: string;
  status: string;
  contact_count: number;
}

export type ScanAlertStatus =
  | "sent"
  | "partial"
  | "failed"
  | "cooldown"
  | "suppressed_cooldown"
  | "disabled"
  | "no_contacts";

export interface ScanAlertResponse {
  alert_event_id: string;
  status: ScanAlertStatus | string;
  notified_at: string | null;
  contact_count: number;
}

export interface EmergencySuggestionItem {
  id: string;
  kind: "add_medication" | "remove_medication" | "add_condition" | string;
  payload: Record<string, unknown>;
  reason: string;
  created_at: string;
}

export interface SuggestionActionResponse {
  id: string;
  status: "approved" | "dismissed";
}

export interface EmergencyHeadline {
  key: string;
  title: string;
  text: string;
}

export interface EmergencyGuidanceItem {
  key: string;
  display_name: string;
  look_for: string;
  do: string[];
  dont: string[];
  call_108_if: string[];
  reviewed: boolean;
}

export interface PublicEmergencyContact {
  name: string;
  relation: string;
  phone: string;
}

export interface EmergencyNumbers {
  general: string;
  ambulance: string;
}

export interface PublicEmergencyResponse {
  first_name: string;
  surname_initial: string;
  age: number;
  blood_group: string;
  blood_group_note: string;
  headline: EmergencyHeadline | null;
  allergies: string[];
  conditions: EmergencyConditionItem[];
  medications: EmergencyMedicationItem[];
  guidance: EmergencyGuidanceItem[];
  contacts: PublicEmergencyContact[];
  notes: string;
  emergency_numbers: EmergencyNumbers;
  updated_at: string;
  entered_by: string;
}

export interface ConfirmedRecordItem {
  id: string;
  document_id: string;
  record_type: string;
  record_date: string | null;
  doctor_name: string | null;
  clinic_name: string | null;
  fields: Record<string, unknown>;
  confirmed: boolean;
  edited_by_user: boolean;
  original_retained: boolean;
}

export interface PaginatedRecordsResponse {
  items: ConfirmedRecordItem[];
  total: number;
  page: number;
  page_size: number;
}

export interface UserSettingsSubset {
  timezone: string;
}

export class ApiError extends Error {
  readonly status: number;
  readonly detail: string;

  constructor(status: number, detail: string) {
    super(detail);
    this.name = "ApiError";
    this.status = status;
    this.detail = detail;
  }
}

export interface EmergencyApiClientOptions {
  baseUrl?: string;
  getAccessToken?: () => string | null;
  refreshAccessToken?: () => Promise<string | null>;
  onUnauthorized?: () => void;
  fetchImpl?: typeof fetch;
}

async function parseErrorDetail(response: Response): Promise<string> {
  try {
    const data = (await response.json()) as { detail?: unknown };
    if (typeof data?.detail === "string" && data.detail.trim()) {
      return data.detail;
    }
    if (Array.isArray(data?.detail) && data.detail.length > 0) {
      const first = data.detail[0] as { msg?: string };
      if (typeof first?.msg === "string") {
        return first.msg;
      }
    }
  } catch {
    // Fall through to status text when body is not JSON.
  }
  return response.statusText || `Request failed (${response.status})`;
}

export function createEmergencyApi(options: EmergencyApiClientOptions = {}) {
  const baseUrl = (options.baseUrl ?? "/api").replace(/\/+$/, "");
  const fetchFn = options.fetchImpl ?? fetch;

  async function request<T>(
    path: string,
    init: RequestInit = {},
    config: { auth?: boolean; allow404Null?: boolean } = {},
  ): Promise<T> {
    const auth = config.auth ?? true;

    const execute = async (tokenOverride?: string | null): Promise<Response> => {
      const headers = new Headers(init.headers);
      if (init.body && !headers.has("Content-Type")) {
        headers.set("Content-Type", "application/json");
      }
      if (auth) {
        const token = tokenOverride ?? options.getAccessToken?.() ?? null;
        if (token) {
          headers.set("Authorization", `Bearer ${token}`);
        }
      }

      return fetchFn(`${baseUrl}${path}`, {
        ...init,
        headers,
        credentials: "include",
      });
    };

    let response = await execute();

    if (auth && response.status === 401 && options.refreshAccessToken) {
      const refreshedToken = await options.refreshAccessToken();
      if (refreshedToken) {
        response = await execute(refreshedToken);
      }
    }

    if (auth && response.status === 401) {
      options.onUnauthorized?.();
    }

    if (config.allow404Null && response.status === 404) {
      return null as T;
    }

    if (!response.ok) {
      const detail = await parseErrorDetail(response);
      throw new ApiError(response.status, detail);
    }

    if (response.status === 204) {
      return undefined as T;
    }

    return (await response.json()) as T;
  }

  return {
    // Owner Emergency APIs (Member B)
    listGuidanceConditions(): Promise<GuidanceConditionSummary[]> {
      return request<GuidanceConditionSummary[]>("/guidance/conditions");
    },

    getEmergencyProfile(): Promise<EmergencyProfilePayload | null> {
      return request<EmergencyProfilePayload | null>(
        "/emergency/profile",
        {},
        { allow404Null: true },
      );
    },

    upsertEmergencyProfile(
      payload: EmergencyProfilePayload,
    ): Promise<EmergencyProfilePayload> {
      return request<EmergencyProfilePayload>("/emergency/profile", {
        method: "PUT",
        body: JSON.stringify(payload),
      });
    },

    getEmergencyPreview(): Promise<PublicEmergencyResponse> {
      return request<PublicEmergencyResponse>("/emergency/preview");
    },

    listEmergencyContacts(): Promise<EmergencyContactOut[]> {
      return request<EmergencyContactOut[]>("/emergency/contacts");
    },

    createEmergencyContact(
      payload: EmergencyContactIn,
    ): Promise<EmergencyContactOut> {
      return request<EmergencyContactOut>("/emergency/contacts", {
        method: "POST",
        body: JSON.stringify(payload),
      });
    },

    updateEmergencyContact(
      contactId: string,
      payload: EmergencyContactIn,
    ): Promise<EmergencyContactOut> {
      return request<EmergencyContactOut>(
        `/emergency/contacts/${encodeURIComponent(contactId)}`,
        {
          method: "PUT",
          body: JSON.stringify(payload),
        },
      );
    },

    deleteEmergencyContact(contactId: string): Promise<void> {
      return request<void>(
        `/emergency/contacts/${encodeURIComponent(contactId)}`,
        {
          method: "DELETE",
        },
      );
    },

    getEmergencyQr(download = false): Promise<QrStatusResponse | null> {
      const query = download ? "?download=1" : "";
      return request<QrStatusResponse | null>(
        `/emergency/qr${query}`,
        {},
        { allow404Null: true },
      );
    },

    createEmergencyQr(): Promise<QrStatusResponse> {
      return request<QrStatusResponse>("/emergency/qr", { method: "POST" });
    },

    rotateEmergencyQr(): Promise<QrRotateResponse> {
      return request<QrRotateResponse>("/emergency/qr/rotate", {
        method: "POST",
      });
    },

    sendTestAlert(): Promise<TestAlertResponse> {
      return request<TestAlertResponse>("/emergency/test-alert", {
        method: "POST",
      });
    },

    listEmergencySuggestions(): Promise<EmergencySuggestionItem[]> {
      return request<EmergencySuggestionItem[]>("/emergency/suggestions");
    },

    approveEmergencySuggestion(
      suggestionId: string,
    ): Promise<SuggestionActionResponse> {
      return request<SuggestionActionResponse>(
        `/emergency/suggestions/${encodeURIComponent(suggestionId)}/approve`,
        { method: "POST" },
      );
    },

    dismissEmergencySuggestion(
      suggestionId: string,
    ): Promise<SuggestionActionResponse> {
      return request<SuggestionActionResponse>(
        `/emergency/suggestions/${encodeURIComponent(suggestionId)}/dismiss`,
        { method: "POST" },
      );
    },

    // Cross-module owner reads (Member C & Member D settings)
    listConfirmedPrescriptionRecords(): Promise<PaginatedRecordsResponse> {
      return request<PaginatedRecordsResponse>(
        "/records?type=prescription_item&page=1&page_size=100",
      );
    },

    getUserSettings(): Promise<UserSettingsSubset> {
      return request<UserSettingsSubset>("/settings");
    },

    // Public Emergency APIs (unauthenticated)
    getPublicEmergency(token: string): Promise<PublicEmergencyResponse> {
      return request<PublicEmergencyResponse>(
        `/public/emergency/${encodeURIComponent(token)}`,
        {},
        { auth: false },
      );
    },

    triggerEmergencyScan(token: string): Promise<ScanAlertResponse> {
      return request<ScanAlertResponse>(
        `/public/emergency/${encodeURIComponent(token)}/scan`,
        { method: "POST" },
        { auth: false },
      );
    },

    retryEmergencyAlert(token: string): Promise<ScanAlertResponse> {
      return request<ScanAlertResponse>(
        `/public/emergency/${encodeURIComponent(token)}/retry-alert`,
        { method: "POST" },
        { auth: false },
      );
    },
  };
}

export type EmergencyApiClient = ReturnType<typeof createEmergencyApi>;
export const defaultEmergencyApi = createEmergencyApi();
