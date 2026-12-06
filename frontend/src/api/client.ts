import type {
  AdherenceStats,
  AuditLogItem,
  AuthLoginResponse,
  AuthRegisterResponse,
  ConfirmDocumentResponse,
  DocumentDetail,
  DocumentListItem,
  DocumentUploadType,
  EmergencyContact,
  EmergencyProfile,
  EmergencyQrInfo,
  EmergencySuggestion,
  GuidanceConditionMeta,
  HomeSummary,
  InsightItem,
  LabReportSummary,
  LabTestSeries,
  LabTestSummary,
  OcrMethod,
  PaginatedResponse,
  PrecheckResponse,
  PublicEmergencyPayload,
  PublicScanResponse,
  PublicSharePayload,
  ReminderPlan,
  ReminderPlanInput,
  ShareLinkItem,
  TimelineRecord,
  TodayRemindersResponse,
  UserProfile,
  UserSettings,
} from './types';
import {
  DEMO_USERS,
  buildDemoLabSummaries,
  buildDemoSharePayload,
  buildPublicEmergencyPayload,
} from './mockData';
import { FIRST_AID_GUIDANCE } from './firstAidGuidance';
import { resolveReminderTime } from '../lib/reminders';

export const USE_MOCKS = import.meta.env.VITE_USE_MOCKS === 'true';

// Access token lives ONLY in memory (never localStorage or sessionStorage).
let accessToken: string | null = null;
let refreshPromise: Promise<string | null> | null = null;
let activeMockEmail: string | null = null;
let onUnauthorizedHandler: (() => void) | null = null;

export function setAccessToken(token: string | null) {
  accessToken = token;
}

export function getAccessToken(): string | null {
  return accessToken;
}

export function setOnUnauthorized(handler: (() => void) | null) {
  onUnauthorizedHandler = handler;
}

export class ApiError extends Error {
  status: number;
  retryAfter?: number;

  constructor(status: number, message: string, retryAfter?: number) {
    super(message);
    this.status = status;
    this.retryAfter = retryAfter;
  }
}

async function refreshAccessToken(): Promise<string | null> {
  if (refreshPromise) return refreshPromise;
  refreshPromise = (async () => {
    try {
      const res = await fetch('/api/auth/refresh', {
        method: 'POST',
        credentials: 'include',
      });
      if (!res.ok) {
        accessToken = null;
        return null;
      }
      const data = (await res.json()) as { access_token: string };
      accessToken = data.access_token;
      return accessToken;
    } catch {
      accessToken = null;
      return null;
    } finally {
      refreshPromise = null;
    }
  })();
  return refreshPromise;
}

async function request<T>(
  path: string,
  options: RequestInit & { isPublic?: boolean; skipAuthRetry?: boolean } = {}
): Promise<T> {
  const { isPublic = false, skipAuthRetry = false, headers: customHeaders, ...rest } = options;

  const headers = new Headers(customHeaders);
  if (!isPublic && accessToken) {
    headers.set('Authorization', `Bearer ${accessToken}`);
  }
  if (rest.body && !(rest.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch(`/api${path}`, {
    ...rest,
    headers,
    credentials: 'include',
  });

  if (res.status === 401 && !isPublic && !skipAuthRetry) {
    const newToken = await refreshAccessToken();
    if (newToken) {
      return request<T>(path, { ...options, skipAuthRetry: true });
    }
    onUnauthorizedHandler?.();
  }

  if (res.status === 204) {
    return undefined as T;
  }

  const text = await res.text();
  let json: { detail?: string } | null = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }

  if (!res.ok) {
    const retryHeader = res.headers.get('Retry-After');
    const retryAfter = retryHeader ? Number(retryHeader) : undefined;
    const msg =
      res.status === 429 && json?.detail === 'quota'
        ? 'quota'
        : res.status === 429
        ? 'Please wait a moment and try again.'
        : json?.detail || `Request failed (${res.status})`;
    throw new ApiError(res.status, msg, retryAfter);
  }

  return json as T;
}

export async function fetchAuthenticatedBlobUrl(path: string): Promise<string> {
  if (USE_MOCKS) {
    const acct = getMockAccount();
    if (path.startsWith('/documents/') && path.includes('/file')) {
      const id = path.split('/')[2];
      return acct.documentPreviews[id] || '';
    }
    return '';
  }

  const headers = new Headers();
  if (accessToken) headers.set('Authorization', `Bearer ${accessToken}`);
  let res = await fetch(`/api${path}`, { headers, credentials: 'include' });
  if (res.status === 401) {
    const newToken = await refreshAccessToken();
    if (newToken) {
      headers.set('Authorization', `Bearer ${newToken}`);
      res = await fetch(`/api${path}`, { headers, credentials: 'include' });
    }
  }
  if (!res.ok) throw new ApiError(res.status, 'Could not load file');
  const blob = await res.blob();
  return URL.createObjectURL(blob);
}

// --- Mock helpers ---
function getMockAccount() {
  const email = activeMockEmail || 'demo.rohan@example.com';
  return DEMO_USERS[email] || DEMO_USERS['demo.rohan@example.com'];
}

function addMockAudit(
  acct: ReturnType<typeof getMockAccount>,
  event_type: string,
  actor_type: AuditLogItem['actor_type'],
  actor_label: string,
  details: Record<string, unknown> = {},
  result: AuditLogItem['result'] = 'success'
) {
  acct.audit.unshift({
    id: `aud-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    created_at: new Date().toISOString(),
    event_type,
    actor_type,
    actor_label,
    details,
    ip_prefix: '103.21.x.x',
    result,
  });
}

function findAccountByQrToken(token: string) {
  for (const acct of Object.values(DEMO_USERS)) {
    if (acct.qr.active && acct.qr.token === token) return acct;
  }
  return null;
}

function findShareByToken(token: string) {
  for (const acct of Object.values(DEMO_USERS)) {
    const share = acct.shares.find((s) => s.token === token);
    if (share) return { acct, share };
  }
  return null;
}

function buildEmptyManualDetail(id: string, originalRetained: boolean): DocumentDetail {
  return {
    id,
    status: 'needs_review',
    doc_type: 'prescription',
    page_count: 1,
    ocr_method: 'manual',
    is_handwritten: false,
    original_retained: originalRetained,
    header: {
      record_date: { value: new Date().toISOString().slice(0, 10), confidence: 1, flagged: false },
      doctor_name: { value: '', confidence: 1, flagged: false },
      clinic_name: { value: '', confidence: 1, flagged: false },
    },
    items: [
      {
        item_id: `manual-${Date.now()}`,
        kind: 'prescription_item',
        fields: {
          drug_name: { value: '', confidence: 1, flagged: false },
          strength: { value: '', confidence: 1, flagged: false },
          frequency: { value: '1-0-1', text: 'Twice daily', confidence: 1, flagged: false },
          duration: { value: '30 days', confidence: 1, flagged: false },
          timing: { value: 'After food', confidence: 1, flagged: false },
        },
      },
    ],
    lab_items: [],
    warnings: [],
  };
}

// --- API Methods ---
export const api = {
  // Auth
  async login(email: string, password: string): Promise<AuthLoginResponse> {
    if (!USE_MOCKS) {
      const res = await request<AuthLoginResponse>('/auth/login', {
        method: 'POST',
        isPublic: true,
        body: JSON.stringify({ email, password }),
      });
      setAccessToken(res.access_token);
      return res;
    }

    const key = email.trim().toLowerCase();
    const acct = DEMO_USERS[key];
    if (!acct || acct.password !== password) {
      throw new ApiError(401, 'Invalid email or password');
    }
    activeMockEmail = key;
    const token = `mock-jwt-${acct.user.id}-${Date.now()}`;
    setAccessToken(token);
    addMockAudit(acct, 'login_success', 'owner', acct.user.full_name);
    return { access_token: token, expires_in: 900, user: acct.user };
  },

  async sendVerificationCode(channel: 'email' | 'phone', target: string): Promise<{ message: string }> {
    return request<{ message: string }>('/auth/verify-contact/send', {
      method: 'POST',
      isPublic: true,
      body: JSON.stringify({ channel, target }),
    });
  },

  async confirmVerificationCode(
    channel: 'email' | 'phone',
    target: string,
    code: string
  ): Promise<{ verified: boolean; verification_token?: string }> {
    return request<{ verified: boolean; verification_token?: string }>('/auth/verify-contact/confirm', {
      method: 'POST',
      isPublic: true,
      body: JSON.stringify({ channel, target, code }),
    });
  },

  async register(body: {
    full_name: string;
    email: string;
    password: string;
    date_of_birth: string;
    phone?: string;
    accepted_prototype_notice: boolean;
    verification_token?: string;
  }): Promise<AuthRegisterResponse> {
    if (!USE_MOCKS) {
      return request<AuthRegisterResponse>('/auth/register', {
        method: 'POST',
        isPublic: true,
        body: JSON.stringify(body),
      });
    }

    const key = body.email.trim().toLowerCase();
    if (DEMO_USERS[key]) {
      throw new ApiError(409, 'An account with this email already exists.');
    }
    const birthYear = new Date(body.date_of_birth).getFullYear();
    const age = Math.max(13, new Date().getFullYear() - birthYear);
    const newUser: UserProfile = {
      id: `user-${Date.now()}`,
      full_name: body.full_name,
      email: key,
      date_of_birth: body.date_of_birth,
      age,
      phone: body.phone || null,
      onboarding: { document: false, profile: false, contact: false, qr: false, reminders: false },
    };
    DEMO_USERS[key] = {
      ...DEMO_USERS['demo.ananya@example.com'],
      password: body.password,
      user: newUser,
      documents: [],
      documentDetails: {},
      documentPreviews: {},
      records: [],
      labSeries: {},
      labReports: [],
      reminderPlans: [],
      todayDoses: [],
      contacts: [],
      suggestions: [],
      shares: [],
      audit: [],
    };
    return { user: newUser };
  },

  async logout(): Promise<void> {
    if (!USE_MOCKS) {
      try {
        await request<void>('/auth/logout', { method: 'POST', skipAuthRetry: true });
      } finally {
        setAccessToken(null);
      }
      return;
    }
    if (activeMockEmail && DEMO_USERS[activeMockEmail]) {
      addMockAudit(DEMO_USERS[activeMockEmail], 'logout', 'owner', DEMO_USERS[activeMockEmail].user.full_name);
    }
    activeMockEmail = null;
    setAccessToken(null);
  },

  async getMe(): Promise<UserProfile> {
    if (!USE_MOCKS) return request<UserProfile>('/me');
    if (!accessToken) throw new ApiError(401, 'Not authenticated');
    return getMockAccount().user;
  },

  // Settings & Push
  async getSettings(): Promise<UserSettings> {
    if (!USE_MOCKS) return request<UserSettings>('/settings');
    return getMockAccount().settings;
  },

  async updateSettings(settings: UserSettings): Promise<UserSettings> {
    if (!USE_MOCKS) {
      return request<UserSettings>('/settings', {
        method: 'PUT',
        body: JSON.stringify(settings),
      });
    }
    const acct = getMockAccount();
    acct.settings = settings;
    acct.reminderPlans = acct.reminderPlans.map((p) => ({
      ...p,
      times: p.times.map((t) => ({
        ...t,
        resolved_time: resolveReminderTime(t, settings.meal_times),
      })),
    }));
    return acct.settings;
  },

  async getVapidKey(): Promise<{ key: string }> {
    if (!USE_MOCKS) return request<{ key: string }>('/push/vapid-public-key');
    return { key: 'BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U' };
  },

  async subscribePush(sub: {
    endpoint: string;
    keys: { p256dh: string; auth: string };
    user_agent: string;
  }): Promise<{ status: string }> {
    if (!USE_MOCKS) {
      return request<{ status: string }>('/push/subscribe', { method: 'POST', body: JSON.stringify(sub) });
    }
    const acct = getMockAccount();
    acct.user.onboarding.reminders = true;
    addMockAudit(acct, 'push_enabled', 'owner', acct.user.full_name);
    return { status: 'subscribed' };
  },

  async unsubscribePush(endpoint: string): Promise<void> {
    if (!USE_MOCKS) {
      return request<void>('/push/subscribe', {
        method: 'DELETE',
        body: JSON.stringify({ endpoint }),
      });
    }
    const acct = getMockAccount();
    addMockAudit(acct, 'push_disabled', 'owner', acct.user.full_name);
  },

  async testPush(): Promise<{ sent: number }> {
    if (!USE_MOCKS) return request<{ sent: number }>('/push/test', { method: 'POST' });
    return { sent: 1 };
  },

  // Home & Insights
  async getHomeSummary(): Promise<HomeSummary> {
    if (!USE_MOCKS) return request<HomeSummary>('/home/summary');
    const acct = getMockAccount();
    const needsReview = acct.documents.filter((d) => d.status === 'needs_review').length;
    const labs = Object.values(acct.labSeries);
    const withinRange = labs.filter((l) => l.latest?.flag === 'normal').length;
    const outOfRange = labs.filter((l) => l.latest && l.latest.flag !== 'normal').length;
    const profileReady = Boolean(acct.emergencyProfile.blood_group);
    const contactReady = acct.contacts.length > 0;
    const qrReady = acct.qr.active;
    const medsReady = acct.emergencyProfile.critical_medications.length > 0;
    const done = [profileReady, contactReady, qrReady, medsReady].filter(Boolean).length;

    return {
      counts: {
        documents: acct.documents.length,
        confirmed_records: acct.records.length,
        needs_review: needsReview,
      },
      lab_overview: {
        within_range: withinRange,
        out_of_range: outOfRange,
        tests_with_history: labs.filter((l) => l.points.length >= 2).length,
      },
      readiness: {
        profile: profileReady,
        contact: contactReady,
        qr: qrReady,
        medications: medsReady,
        done,
        total: 4,
      },
      pending_suggestions: acct.suggestions.length,
    };
  },

  async getInsights(): Promise<InsightItem[]> {
    if (!USE_MOCKS) return request<InsightItem[]>('/insights');
    const acct = getMockAccount();
    const insights: InsightItem[] = [];
    const needsReview = acct.documents.filter((d) => d.status === 'needs_review').length;
    if (needsReview > 0) {
      insights.push({
        id: 'ins-review',
        severity: 'attention',
        text: `${needsReview} document${needsReview > 1 ? 's are' : ' is'} waiting for your review.`,
        link: '/records?tab=documents',
      });
    }
    if (acct.suggestions.length > 0) {
      insights.push({
        id: 'ins-sug',
        severity: 'attention',
        text: `${acct.suggestions.length} suggested update${acct.suggestions.length > 1 ? 's' : ''} for your emergency profile.`,
        link: '/emergency?tab=profile',
      });
    }
    const hba1c = acct.labSeries['hba1c'];
    if (hba1c && hba1c.latest && hba1c.previous) {
      insights.push({
        id: 'ins-hba1c-range',
        severity: hba1c.latest.flag === 'normal' ? 'info' : 'attention',
        text: `HbA1c is ${hba1c.latest.flag === 'high' ? 'above' : 'within'} the reference range (${hba1c.latest.value}%; range ${hba1c.ref_low}–${hba1c.ref_high}).`,
        link: '/labs?test=hba1c',
      });
      insights.push({
        id: 'ins-hba1c-change',
        severity: 'info',
        text: `HbA1c is lower than your previous report (${hba1c.latest.value} vs ${hba1c.previous.value}).`,
        link: '/labs?test=hba1c',
      });
    }
    const hb = acct.labSeries['haemoglobin'];
    if (hb && hb.latest) {
      insights.push({
        id: 'ins-hb',
        severity: 'info',
        text: `Haemoglobin is within the reference range (${hb.latest.value} ${hb.unit}).`,
        link: '/labs?test=haemoglobin',
      });
    }
    return insights.slice(0, 5);
  },

  // Documents & OCR (including Handwriting via Google Cloud Vision + Assisted Manual Entry)
  async precheckDocument(file: File): Promise<PrecheckResponse> {
    if (!USE_MOCKS) {
      const form = new FormData();
      form.append('file', file);
      return request<PrecheckResponse>('/documents/precheck', { method: 'POST', body: form });
    }
    const lower = file.name.toLowerCase();
    const issues: PrecheckResponse['issues'] = [];
    if (lower.includes('blur')) {
      issues.push({ code: 'blurry', message: 'Looks blurry — text edges are soft.' });
    }
    if (lower.includes('dark')) {
      issues.push({ code: 'dark', message: 'Too dark — uneven lighting or shadow across page.' });
    }
    if (file.size < 1024 && !lower.endsWith('.svg')) {
      issues.push({ code: 'small', message: 'Image resolution looks very small.' });
    }
    return {
      ok: issues.length === 0,
      issues,
      tips: [
        'Place the page on a flat surface in bright, even light.',
        'Hold the camera steady and ensure all four corners are inside the frame.',
      ],
    };
  },

  async uploadDocument(
    file: File,
    docType: DocumentUploadType,
    options?: { handwritten?: boolean; handwriting_consent?: boolean; manualFallback?: boolean }
  ): Promise<{ id: string; status: string; ocr_method: OcrMethod }> {
    const isHandwritten = Boolean(options?.handwritten || docType === 'handwritten');
    const backendDocType = docType === 'handwritten' ? 'prescription' : docType;

    if (!USE_MOCKS) {
      const form = new FormData();
      form.append('file', file);
      form.append('doc_type', backendDocType);
      form.append('handwritten', String(isHandwritten));
      form.append('handwriting_consent', String(Boolean(options?.handwriting_consent)));
      const created = await request<{ id: string; status: string; ocr_method: OcrMethod }>('/documents', {
        method: 'POST',
        body: form,
      });
      if (options?.manualFallback) {
        await api.manualDocument(created.id);
        return { id: created.id, status: 'needs_review', ocr_method: 'manual' };
      }
      return created;
    }

    if (isHandwritten && !options?.handwriting_consent && !options?.manualFallback) {
      throw new ApiError(400, 'Handwriting reading requires consent.');
    }

    const acct = getMockAccount();
    const newId = `doc-${Date.now()}`;
    const resolvedType =
      backendDocType === 'auto'
        ? file.name.toLowerCase().includes('lab')
          ? 'lab_report'
          : 'prescription'
        : backendDocType;

    const reader = new FileReader();
    const previewPromise = new Promise<string>((resolve) => {
      reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
      reader.readAsDataURL(file);
    });
    const previewUrl = await previewPromise;
    if (previewUrl) acct.documentPreviews[newId] = previewUrl;

    const ocrMethod: OcrMethod = options?.manualFallback
      ? 'manual'
      : isHandwritten
      ? 'cloud_vision'
      : 'tesseract';

    acct.documents.unshift({
      id: newId,
      filename: file.name,
      doc_type: resolvedType,
      status: 'needs_review',
      uploaded_at: new Date().toISOString(),
      flagged_count: options?.manualFallback ? 0 : isHandwritten ? 6 : resolvedType === 'prescription' ? 2 : 1,
      original_retained: true,
      ocr_method: ocrMethod,
      is_handwritten: isHandwritten && !options?.manualFallback,
      summary_title: `${isHandwritten ? 'Handwritten ' : ''}${resolvedType === 'prescription' ? 'Prescription' : 'Lab Report'} — ${file.name}`,
    });

    if (options?.manualFallback) {
      acct.documentDetails[newId] = buildEmptyManualDetail(newId, true);
    } else if (isHandwritten) {
      // Every field flagged and confidence capped at 0.79 per 05_OCR.md v4 §10.4
      acct.documentDetails[newId] = {
        id: newId,
        status: 'needs_review',
        doc_type: 'prescription',
        page_count: 1,
        ocr_method: 'cloud_vision',
        is_handwritten: true,
        original_retained: true,
        header: {
          record_date: { value: new Date().toISOString().slice(0, 10), confidence: 0.74, flagged: true },
          doctor_name: { value: 'Dr. S. Kulkarni', confidence: 0.71, flagged: true },
          clinic_name: { value: 'City Polyclinic', confidence: 0.68, flagged: true },
        },
        items: [
          {
            item_id: `hw-${Date.now()}-1`,
            kind: 'prescription_item',
            fields: {
              drug_name: {
                value: 'Metformn',
                raw: 'Metformn',
                confidence: 0.72,
                flagged: true,
                suggestion: 'Metformin',
              },
              strength: { value: '500 mg', confidence: 0.76, flagged: true },
              frequency: { value: '1-0-1', text: 'Twice daily', confidence: 0.71, flagged: true },
              duration: { value: '30 days', confidence: 0.69, flagged: true },
              timing: { value: 'After food', confidence: 0.65, flagged: true },
            },
          },
        ],
        lab_items: [],
        warnings: ['Handwriting reading is less accurate. Please check every field.'],
      };
      addMockAudit(acct, 'handwriting_sent', 'owner', acct.user.full_name, { pages: 1 });
    } else {
      acct.documentDetails[newId] =
        resolvedType === 'prescription'
          ? {
              id: newId,
              status: 'needs_review',
              doc_type: 'prescription',
              page_count: 1,
              ocr_method: 'tesseract',
              is_handwritten: false,
              original_retained: true,
              header: {
                record_date: { value: new Date().toISOString().slice(0, 10), confidence: 0.91, flagged: false },
                doctor_name: { value: 'Dr. Kavita Nair', confidence: 0.88, flagged: false },
                clinic_name: { value: 'Indiranagar Clinic', confidence: 0.85, flagged: false },
              },
              items: [
                {
                  item_id: `tmp-${Date.now()}-1`,
                  kind: 'prescription_item',
                  fields: {
                    drug_name: {
                      value: 'Amoxyclav',
                      raw: 'Arn0xyclav',
                      confidence: 0.72,
                      flagged: true,
                      suggestion: 'Amoxicillin + Clavulanate',
                    },
                    strength: { value: '625 mg', confidence: 0.94, flagged: false },
                    frequency: { value: '1-0-1', text: 'Twice daily', confidence: 0.76, flagged: true },
                    duration: { value: '5 days', confidence: 0.91, flagged: false },
                    timing: { value: 'After food', confidence: 0.87, flagged: false },
                  },
                },
              ],
              lab_items: [],
              warnings: [],
            }
          : {
              id: newId,
              status: 'needs_review',
              doc_type: 'lab_report',
              page_count: 1,
              ocr_method: 'tesseract',
              is_handwritten: false,
              original_retained: true,
              header: {
                record_date: { value: new Date().toISOString().slice(0, 10), confidence: 0.93, flagged: false },
                report_name: { value: 'Complete Blood Count', confidence: 0.9, flagged: false },
                lab_name: { value: 'City Diagnostics', confidence: 0.88, flagged: false },
              },
              items: [],
              lab_items: [
                {
                  item_id: `tmp-lab-${Date.now()}`,
                  test_name: { value: 'Haemoglobin', confidence: 0.95, flagged: false },
                  value: { value: '13.6', confidence: 0.75, flagged: true },
                  unit: { value: 'g/dL', confidence: 0.94, flagged: false },
                  ref_range: { value: '13.0 - 17.0', confidence: 0.9, flagged: false },
                  flag: 'normal',
                },
              ],
              warnings: [],
            };
    }

    acct.user.onboarding.document = true;
    addMockAudit(acct, 'document_uploaded', 'owner', acct.user.full_name, {
      doc_type: resolvedType,
      size_bytes: file.size,
    });
    return { id: newId, status: 'needs_review', ocr_method: ocrMethod };
  },

  async listDocuments(params?: { status?: string; doc_type?: string; q?: string }): Promise<DocumentListItem[]> {
    if (!USE_MOCKS) {
      const qs = new URLSearchParams();
      if (params?.status) qs.set('status', params.status);
      if (params?.doc_type) qs.set('doc_type', params.doc_type);
      if (params?.q) qs.set('q', params.q);
      const query = qs.toString();
      return request<DocumentListItem[]>(`/documents${query ? `?${query}` : ''}`);
    }
    const acct = getMockAccount();
    return acct.documents.filter((d) => {
      if (params?.status && params.status !== 'all' && d.status !== params.status) return false;
      if (params?.doc_type && params.doc_type !== 'all' && d.doc_type !== params.doc_type) return false;
      if (params?.q) {
        const q = params.q.toLowerCase();
        const title = (d.summary_title || d.filename).toLowerCase();
        if (!title.includes(q) && !d.filename.toLowerCase().includes(q)) return false;
      }
      return true;
    });
  },

  async getDocument(id: string): Promise<DocumentDetail> {
    if (!USE_MOCKS) return request<DocumentDetail>(`/documents/${id}`);
    const acct = getMockAccount();
    const detail = acct.documentDetails[id];
    if (detail) return detail;
    const doc = acct.documents.find((d) => d.id === id);
    if (!doc) throw new ApiError(404, 'Not found');
    const relatedRecords = acct.records.filter((r) => r.document_id === id);
    const firstRec = relatedRecords[0];
    return {
      id: doc.id,
      status: doc.status,
      doc_type: doc.doc_type,
      page_count: 1,
      ocr_method: doc.ocr_method || 'tesseract',
      is_handwritten: Boolean(doc.is_handwritten),
      original_retained: doc.original_retained,
      header: {
        record_date: {
          value: firstRec?.record_date || doc.uploaded_at.slice(0, 10),
          confidence: 0.95,
          flagged: false,
        },
        doctor_name: {
          value: firstRec?.doctor_name || '',
          confidence: 0.95,
          flagged: false,
        },
        clinic_name: {
          value: firstRec?.clinic_name || '',
          confidence: 0.95,
          flagged: false,
        },
        report_name: {
          value: firstRec?.fields?.report_name || doc.summary_title || '',
          confidence: 0.95,
          flagged: false,
        },
        lab_name: {
          value: firstRec?.fields?.lab_name || firstRec?.clinic_name || '',
          confidence: 0.95,
          flagged: false,
        },
      },
      items: relatedRecords
        .filter((r) => r.record_type === 'prescription_item')
        .map((r) => ({
          item_id: r.id,
          kind: 'prescription_item' as const,
          fields: {
            drug_name: { value: r.fields.drug_name || '', confidence: 0.96, flagged: false },
            strength: { value: r.fields.strength || '', confidence: 0.96, flagged: false },
            frequency: {
              value: r.fields.frequency_code || '',
              text: r.fields.frequency_text || '',
              confidence: 0.95,
              flagged: false,
            },
            duration: { value: r.fields.duration_text || '', confidence: 0.95, flagged: false },
            timing: { value: r.fields.timing || '', confidence: 0.95, flagged: false },
          },
        })),
      lab_items: relatedRecords
        .filter((r) => r.record_type === 'lab_report')
        .flatMap((r) =>
          (r.lab_values || []).map((lv, idx) => ({
            item_id: `${r.id}-${idx}`,
            test_name: { value: lv.test_name, confidence: 0.97, flagged: false },
            value: { value: lv.value_text, confidence: 0.97, flagged: false },
            unit: { value: lv.unit, confidence: 0.97, flagged: false },
            ref_range: { value: lv.ref_text, confidence: 0.95, flagged: false },
            flag: lv.flag,
          }))
        ),
      warnings: [],
    };
  },

  async manualDocument(id: string): Promise<DocumentDetail> {
    if (!USE_MOCKS) {
      return request<DocumentDetail>(`/documents/${id}/manual`, { method: 'POST' });
    }
    const acct = getMockAccount();
    const doc = acct.documents.find((d) => d.id === id);
    if (!doc) throw new ApiError(404, 'Not found');
    doc.status = 'needs_review';
    doc.ocr_method = 'manual';
    doc.is_handwritten = false;
    const skeleton = buildEmptyManualDetail(id, doc.original_retained);
    acct.documentDetails[id] = skeleton;
    return skeleton;
  },

  async retryDocument(
    id: string,
    options?: { handwritten?: boolean; handwriting_consent?: boolean }
  ): Promise<{ id: string; status: string; ocr_method: OcrMethod }> {
    if (!USE_MOCKS) {
      return request<{ id: string; status: string; ocr_method: OcrMethod }>(`/documents/${id}/retry`, {
        method: 'POST',
        body: options ? JSON.stringify(options) : undefined,
      });
    }
    const acct = getMockAccount();
    const doc = acct.documents.find((d) => d.id === id);
    if (!doc) throw new ApiError(404, 'Not found');
    doc.status = 'needs_review';
    const ocrMethod: OcrMethod = options?.handwritten ? 'cloud_vision' : 'tesseract';
    doc.ocr_method = ocrMethod;
    doc.is_handwritten = Boolean(options?.handwritten);
    return { id, status: 'needs_review', ocr_method: ocrMethod };
  },

  async confirmDocument(
    id: string,
    payload: DocumentDetail & { checked_all?: boolean }
  ): Promise<ConfirmDocumentResponse> {
    if (!USE_MOCKS) {
      return request<ConfirmDocumentResponse>(`/documents/${id}/confirm`, {
        method: 'PUT',
        body: JSON.stringify(payload),
      });
    }
    const acct = getMockAccount();
    const doc = acct.documents.find((d) => d.id === id);
    if (!doc) throw new ApiError(404, 'Not found');
    if (payload.is_handwritten && !payload.checked_all) {
      throw new ApiError(400, 'Please tick "I checked every field against the original" before confirming.');
    }
    doc.status = 'confirmed';
    doc.flagged_count = 0;

    // Replace previous records for this document if re-confirming/editing
    acct.records = acct.records.filter((r) => r.document_id !== id);

    const createdRecords: TimelineRecord[] = [];
    const reminderDefaults: ReminderPlanInput[] = [];
    const dateVal = payload.header.record_date.value || new Date().toISOString().slice(0, 10);

    if (payload.doc_type !== 'lab_report') {
      for (const item of payload.items) {
        const recId = `rec-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`;
        const rec: TimelineRecord = {
          id: recId,
          document_id: id,
          record_type: 'prescription_item',
          record_date: dateVal,
          doctor_name: payload.header.doctor_name?.value || null,
          clinic_name: payload.header.clinic_name?.value || null,
          fields: {
            drug_name: item.fields.drug_name.value,
            strength: item.fields.strength.value,
            frequency_code: item.fields.frequency.value,
            frequency_text: item.fields.frequency.text || '',
            duration_text: item.fields.duration.value,
            timing: item.fields.timing.value,
          },
          confirmed: true,
          confirmed_at: new Date().toISOString(),
          edited_by_user: true,
          original_retained: doc.original_retained,
          is_handwritten: payload.is_handwritten,
          ocr_method: payload.ocr_method,
        };
        acct.records.unshift(rec);
        createdRecords.push(rec);

        const freq = (item.fields.frequency.value || '').toUpperCase();
        const isAsNeeded = freq.includes('SOS') || freq.includes('PRN');
        const timingLower = (item.fields.timing.value || '').toLowerCase();
        const relation: 'before' | 'after' | 'at' = timingLower.includes('before')
          ? 'before'
          : timingLower.includes('after')
          ? 'after'
          : 'at';
        const offset = relation === 'at' ? 0 : 30;
        const times = isAsNeeded
          ? []
          : freq === '1-0-1' || freq === 'BD'
          ? [
              { anchor: 'breakfast' as const, relation, offset_minutes: offset, custom_time: null, days_of_week: null, enabled: true },
              { anchor: 'dinner' as const, relation, offset_minutes: offset, custom_time: null, days_of_week: null, enabled: true },
            ]
          : [
              { anchor: 'breakfast' as const, relation, offset_minutes: offset, custom_time: null, days_of_week: null, enabled: true },
            ];
        reminderDefaults.push({
          record_id: recId,
          drug_name: item.fields.drug_name.value,
          dose_text: item.fields.strength.value,
          start_date: new Date().toISOString().slice(0, 10),
          end_date: null,
          as_needed: isAsNeeded,
          times,
        });
      }
    } else {
      const recId = `rec-lab-${Date.now()}`;
      const reportName = payload.header.report_name?.value || doc.summary_title || 'Lab Report';
      const labName = payload.header.lab_name?.value || 'Diagnostics Lab';
      const labValues = payload.lab_items.map((li) => ({
        test_name: li.test_name.value,
        test_key: li.test_name.value.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, ''),
        value_text: li.value.value,
        unit: li.unit.value,
        ref_text: li.ref_range.value,
        flag: li.flag,
      }));
      const rec: TimelineRecord = {
        id: recId,
        document_id: id,
        record_type: 'lab_report',
        record_date: dateVal,
        doctor_name: null,
        clinic_name: labName,
        fields: {
          report_name: reportName,
          lab_name: labName,
          sample_date: dateVal,
        },
        lab_values: labValues,
        confirmed: true,
        confirmed_at: new Date().toISOString(),
        edited_by_user: true,
        original_retained: doc.original_retained,
      };
      acct.records.unshift(rec);
      createdRecords.push(rec);

      const outCount = labValues.filter((lv) => lv.flag !== 'normal' && lv.flag !== 'unknown').length;
      const reportSummary: LabReportSummary = {
        document_id: id,
        date: dateVal,
        report_name: reportName,
        key_tests: labValues.slice(0, 3).map((lv) => ({
          name: lv.test_name,
          value: lv.value_text,
          unit: lv.unit,
          flag: lv.flag,
        })),
        status: outCount > 0 ? `${outCount} out of range` : 'All within range',
      };
      acct.labReports = [
        reportSummary,
        ...acct.labReports.filter((r) => r.document_id !== id),
      ];

      for (const lv of labValues) {
        const numericVal = parseFloat(lv.value_text);
        if (Number.isNaN(numericVal)) continue;
        const rangeMatch = lv.ref_text.match(/(\d+(?:\.\d+)?)\s*[-–]\s*(\d+(?:\.\d+)?)/);
        const parsedLow = rangeMatch ? parseFloat(rangeMatch[1]) : null;
        const parsedHigh = rangeMatch ? parseFloat(rangeMatch[2]) : null;
        const existingSeries = acct.labSeries[lv.test_key];
        if (existingSeries) {
          const updatedPoints = [
            ...existingSeries.points.filter((p) => !(p.document_id === id && p.date === dateVal)),
            { date: dateVal, value: numericVal, flag: lv.flag, document_id: id },
          ].sort((a, b) => a.date.localeCompare(b.date));
          const latestPt = updatedPoints[updatedPoints.length - 1];
          const prevPt = updatedPoints.length >= 2 ? updatedPoints[updatedPoints.length - 2] : null;
          existingSeries.points = updatedPoints;
          existingSeries.latest = { value: latestPt.value, date: latestPt.date, flag: latestPt.flag };
          existingSeries.previous = prevPt ? { value: prevPt.value, date: prevPt.date } : null;
          existingSeries.delta = prevPt ? Number((latestPt.value - prevPt.value).toFixed(2)) : null;
        } else {
          acct.labSeries[lv.test_key] = {
            test_key: lv.test_key,
            display_name: lv.test_name,
            unit: lv.unit,
            ref_low: parsedLow,
            ref_high: parsedHigh,
            latest: { value: numericVal, date: dateVal, flag: lv.flag },
            previous: null,
            delta: null,
            points: [{ date: dateVal, value: numericVal, flag: lv.flag, document_id: id }],
          };
        }
      }
    }

    addMockAudit(acct, 'record_confirmed', 'owner', acct.user.full_name, {
      record_count: createdRecords.length,
    });
    return { records: createdRecords, reminder_defaults: reminderDefaults, suggestions_created: 0 };
  },

  async deleteDocumentOriginal(id: string): Promise<void> {
    if (!USE_MOCKS) return request<void>(`/documents/${id}/original`, { method: 'DELETE' });
    const acct = getMockAccount();
    const doc = acct.documents.find((d) => d.id === id);
    if (doc) doc.original_retained = false;
    acct.records.forEach((r) => {
      if (r.document_id === id) r.original_retained = false;
    });
    addMockAudit(acct, 'document_original_deleted', 'owner', acct.user.full_name, { document_id: id });
  },

  async deleteDocument(id: string): Promise<void> {
    if (!USE_MOCKS) return request<void>(`/documents/${id}`, { method: 'DELETE' });
    const acct = getMockAccount();
    acct.documents = acct.documents.filter((d) => d.id !== id);
    acct.records = acct.records.filter((r) => r.document_id !== id);
    acct.labReports = acct.labReports.filter((r) => r.document_id !== id);
  },

  // Timeline & Records
  async listRecords(params?: {
    type?: string;
    from?: string;
    to?: string;
    q?: string;
    page?: number;
  }): Promise<PaginatedResponse<TimelineRecord>> {
    if (!USE_MOCKS) {
      const qs = new URLSearchParams();
      if (params?.type && params.type !== 'all') qs.set('type', params.type);
      if (params?.from) qs.set('from', params.from);
      if (params?.to) qs.set('to', params.to);
      if (params?.q) qs.set('q', params.q);
      if (params?.page) qs.set('page', String(params.page));
      return request<PaginatedResponse<TimelineRecord>>(`/records?${qs.toString()}`);
    }
    const acct = getMockAccount();
    const filtered = acct.records.filter((r) => {
      if (params?.type && params.type !== 'all' && r.record_type !== params.type) return false;
      if (params?.from && r.record_date && r.record_date < params.from) return false;
      if (params?.to && r.record_date && r.record_date > params.to) return false;
      if (params?.q) {
        const hay = `${r.doctor_name || ''} ${r.clinic_name || ''} ${JSON.stringify(r.fields)}`.toLowerCase();
        if (!hay.includes(params.q.toLowerCase())) return false;
      }
      return true;
    });
    return { items: filtered, total: filtered.length, page: 1, page_size: 25 };
  },

  async updateRecord(id: string, fields: Record<string, string>): Promise<TimelineRecord> {
    if (!USE_MOCKS) {
      return request<TimelineRecord>(`/records/${id}`, {
        method: 'PUT',
        body: JSON.stringify({ fields }),
      });
    }
    const acct = getMockAccount();
    const rec = acct.records.find((r) => r.id === id);
    if (!rec) throw new ApiError(404, 'Not found');
    rec.fields = { ...rec.fields, ...fields };
    rec.edited_by_user = true;
    return rec;
  },

  async deleteRecord(id: string): Promise<void> {
    if (!USE_MOCKS) return request<void>(`/records/${id}`, { method: 'DELETE' });
    const acct = getMockAccount();
    acct.records = acct.records.filter((r) => r.id !== id);
    addMockAudit(acct, 'record_deleted', 'owner', acct.user.full_name, { record_count: 1 });
  },

  // Labs
  async listLabTests(): Promise<LabTestSummary[]> {
    if (!USE_MOCKS) return request<LabTestSummary[]>('/labs/tests');
    return buildDemoLabSummaries(getMockAccount());
  },

  async getLabSeries(testKey: string): Promise<LabTestSeries> {
    if (!USE_MOCKS) return request<LabTestSeries>(`/labs/${testKey}`);
    const s = getMockAccount().labSeries[testKey];
    if (!s) throw new ApiError(404, 'Not found');
    return s;
  },

  async listLabReports(): Promise<LabReportSummary[]> {
    if (!USE_MOCKS) return request<LabReportSummary[]>('/labs/reports');
    return getMockAccount().labReports;
  },

  // Reminders
  async listReminderPlans(): Promise<ReminderPlan[]> {
    if (!USE_MOCKS) return request<ReminderPlan[]>('/reminders/plans');
    return getMockAccount().reminderPlans.filter((p) => p.active);
  },

  async createReminderPlans(plans: ReminderPlanInput[]): Promise<ReminderPlan[]> {
    if (!USE_MOCKS) {
      return request<ReminderPlan[]>('/reminders/plans', {
        method: 'POST',
        body: JSON.stringify(plans),
      });
    }
    const acct = getMockAccount();
    const created: ReminderPlan[] = plans.map((p) => ({
      ...p,
      id: `plan-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      active: true,
      source: p.record_id ? 'prescription' : 'manual',
      times: p.times.map((t, idx) => ({
        ...t,
        id: `rt-${Date.now()}-${idx}`,
        resolved_time: resolveReminderTime(t, acct.settings.meal_times),
      })),
    }));
    acct.reminderPlans.push(...created);
    for (const plan of created) {
      if (!plan.as_needed) {
        for (const t of plan.times) {
          if (t.enabled) {
            acct.todayDoses.push({
              dose_id: `dose-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
              plan_id: plan.id,
              drug_name: plan.drug_name,
              dose_text: plan.dose_text,
              label: `${t.anchor} · ${t.resolved_time}`,
              scheduled_for: new Date(Date.now() + 3600 * 1000).toISOString(),
              status: 'pending',
              snoozed_until: null,
            });
          }
        }
      }
    }
    acct.user.onboarding.reminders = true;
    addMockAudit(acct, 'reminder_plan_changed', 'owner', acct.user.full_name, { action: 'created' });
    return created;
  },

  async updateReminderPlan(id: string, plan: ReminderPlanInput): Promise<ReminderPlan> {
    if (!USE_MOCKS) {
      return request<ReminderPlan>(`/reminders/plans/${id}`, {
        method: 'PUT',
        body: JSON.stringify(plan),
      });
    }
    const acct = getMockAccount();
    const existing = acct.reminderPlans.find((p) => p.id === id);
    if (!existing) throw new ApiError(404, 'Not found');
    Object.assign(existing, {
      ...plan,
      times: plan.times.map((t, i) => ({
        ...t,
        id: t.id || `rt-${Date.now()}-${i}`,
        resolved_time: resolveReminderTime(t, acct.settings.meal_times),
      })),
    });
    addMockAudit(acct, 'reminder_plan_changed', 'owner', acct.user.full_name, { action: 'updated' });
    return existing;
  },

  async deleteReminderPlan(id: string): Promise<void> {
    if (!USE_MOCKS) return request<void>(`/reminders/plans/${id}`, { method: 'DELETE' });
    const acct = getMockAccount();
    const existing = acct.reminderPlans.find((p) => p.id === id);
    if (existing) existing.active = false;
    acct.todayDoses = acct.todayDoses.filter((d) => d.plan_id !== id);
    addMockAudit(acct, 'reminder_plan_changed', 'owner', acct.user.full_name, { action: 'stopped' });
  },

  async getTodayReminders(dateStr?: string): Promise<TodayRemindersResponse> {
    if (!USE_MOCKS) {
      const qs = dateStr ? `?date=${dateStr}` : '';
      return request<TodayRemindersResponse>(`/reminders/today${qs}`);
    }
    const acct = getMockAccount();
    const asNeeded = acct.reminderPlans
      .filter((p) => p.active && p.as_needed)
      .map((p) => ({ plan_id: p.id, drug_name: p.drug_name, dose_text: p.dose_text }));
    return { doses: acct.todayDoses, as_needed: asNeeded };
  },

  async actOnDose(
    doseId: string,
    action: 'taken' | 'snooze' | 'skip'
  ): Promise<{ dose_id: string; status: string; snoozed_until: string | null }> {
    if (!USE_MOCKS) {
      return request<{ dose_id: string; status: string; snoozed_until: string | null }>(
        `/reminders/doses/${doseId}/action`,
        {
          method: 'POST',
          body: JSON.stringify({ action }),
        }
      );
    }
    const acct = getMockAccount();
    const dose = acct.todayDoses.find((d) => d.dose_id === doseId);
    if (!dose) throw new ApiError(404, 'Not found');
    if (action === 'taken') {
      dose.status = 'taken';
      acct.adherence.taken += 1;
    } else if (action === 'skip') {
      dose.status = 'skipped';
    } else if (action === 'snooze') {
      dose.status = 'snoozed';
      dose.snoozed_until = new Date(Date.now() + 15 * 60 * 1000).toISOString();
    }
    return { dose_id: dose.dose_id, status: dose.status, snoozed_until: dose.snoozed_until };
  },

  async getAdherence(days = 7): Promise<AdherenceStats> {
    if (!USE_MOCKS) return request<AdherenceStats>(`/reminders/adherence?days=${days}`);
    return getMockAccount().adherence;
  },

  // Guidance & Emergency (Owner)
  async listGuidanceConditions(): Promise<GuidanceConditionMeta[]> {
    if (!USE_MOCKS) return request<GuidanceConditionMeta[]>('/guidance/conditions');
    return Object.values(FIRST_AID_GUIDANCE).map((g) => ({
      key: g.key,
      display_name: g.display_name,
      headline: g.headline,
      available: true,
    }));
  },

  async getEmergencyProfile(): Promise<EmergencyProfile> {
    if (!USE_MOCKS) {
      try {
        return await request<EmergencyProfile>('/emergency/profile');
      } catch (err) {
        if (err instanceof ApiError && err.status === 404) {
          return {
            blood_group: 'unknown',
            allergies: [],
            conditions: [],
            headline_condition_key: null,
            critical_medications: [],
            notes: '',
            notify_on_scan: true,
            profile_updated_at: null,
          };
        }
        throw err;
      }
    }
    return getMockAccount().emergencyProfile;
  },

  async updateEmergencyProfile(profile: EmergencyProfile): Promise<EmergencyProfile> {
    if (!USE_MOCKS) {
      return request<EmergencyProfile>('/emergency/profile', {
        method: 'PUT',
        body: JSON.stringify(profile),
      });
    }
    const acct = getMockAccount();
    acct.emergencyProfile = { ...profile, profile_updated_at: new Date().toISOString() };
    acct.user.onboarding.profile = Boolean(profile.blood_group);
    addMockAudit(acct, 'profile_updated', 'owner', acct.user.full_name, {
      sections: ['conditions', 'medications'],
    });
    return acct.emergencyProfile;
  },

  async previewEmergencyPublic(): Promise<PublicEmergencyPayload> {
    if (!USE_MOCKS) return request<PublicEmergencyPayload>('/emergency/preview');
    return buildPublicEmergencyPayload(getMockAccount());
  },

  async listEmergencyContacts(): Promise<EmergencyContact[]> {
    if (!USE_MOCKS) return request<EmergencyContact[]>('/emergency/contacts');
    return getMockAccount().contacts;
  },

  async createEmergencyContact(contact: Omit<EmergencyContact, 'id' | 'position'>): Promise<EmergencyContact> {
    if (!USE_MOCKS) {
      return request<EmergencyContact>('/emergency/contacts', {
        method: 'POST',
        body: JSON.stringify(contact),
      });
    }
    const acct = getMockAccount();
    if (acct.contacts.length >= 2) {
      throw new ApiError(409, 'Maximum 2 emergency contacts allowed.');
    }
    const item: EmergencyContact = {
      ...contact,
      id: `contact-${Date.now()}`,
      position: acct.contacts.length + 1,
    };
    acct.contacts.push(item);
    acct.user.onboarding.contact = true;
    addMockAudit(acct, 'contact_changed', 'owner', acct.user.full_name, { action: 'added' });
    return item;
  },

  async updateEmergencyContact(
    id: string,
    contact: Omit<EmergencyContact, 'id' | 'position'>
  ): Promise<EmergencyContact> {
    if (!USE_MOCKS) {
      return request<EmergencyContact>(`/emergency/contacts/${id}`, {
        method: 'PUT',
        body: JSON.stringify(contact),
      });
    }
    const acct = getMockAccount();
    const existing = acct.contacts.find((c) => c.id === id);
    if (!existing) throw new ApiError(404, 'Not found');
    Object.assign(existing, contact);
    addMockAudit(acct, 'contact_changed', 'owner', acct.user.full_name, { action: 'updated' });
    return existing;
  },

  async deleteEmergencyContact(id: string): Promise<void> {
    if (!USE_MOCKS) return request<void>(`/emergency/contacts/${id}`, { method: 'DELETE' });
    const acct = getMockAccount();
    acct.contacts = acct.contacts.filter((c) => c.id !== id);
    addMockAudit(acct, 'contact_changed', 'owner', acct.user.full_name, { action: 'removed' });
  },

  async getEmergencyQr(): Promise<EmergencyQrInfo> {
    if (!USE_MOCKS) {
      try {
        return await request<EmergencyQrInfo>('/emergency/qr');
      } catch (err) {
        if (err instanceof ApiError && err.status === 404) {
          return {
            active: false,
            created_at: null,
            last_scanned_at: null,
            scan_count: 0,
            url: null,
            qr_png_base64: null,
          };
        }
        throw err;
      }
    }
    return getMockAccount().qr;
  },

  async createEmergencyQr(): Promise<EmergencyQrInfo> {
    if (!USE_MOCKS) return request<EmergencyQrInfo>('/emergency/qr', { method: 'POST' });
    const acct = getMockAccount();
    const token = `${acct.user.id}-qr-${Math.random().toString(36).slice(2, 10)}`;
    acct.qr = {
      active: true,
      token,
      created_at: new Date().toISOString(),
      last_scanned_at: null,
      scan_count: 0,
      url: `${window.location.origin}/e/${token}`,
      qr_png_base64: null,
    };
    acct.user.onboarding.qr = true;
    addMockAudit(acct, 'qr_generated', 'owner', acct.user.full_name);
    return acct.qr;
  },

  async downloadEmergencyQrAudit(): Promise<EmergencyQrInfo> {
    if (!USE_MOCKS) return request<EmergencyQrInfo>('/emergency/qr?download=1');
    const acct = getMockAccount();
    addMockAudit(acct, 'qr_downloaded', 'owner', acct.user.full_name);
    return acct.qr;
  },

  async rotateEmergencyQr(): Promise<EmergencyQrInfo> {
    if (!USE_MOCKS) return request<EmergencyQrInfo>('/emergency/qr/rotate', { method: 'POST' });
    const acct = getMockAccount();
    const token = `${acct.user.id}-qr-${Math.random().toString(36).slice(2, 10)}`;
    acct.qr = {
      active: true,
      token,
      created_at: new Date().toISOString(),
      last_scanned_at: acct.qr.last_scanned_at,
      scan_count: acct.qr.scan_count,
      url: `${window.location.origin}/e/${token}`,
      qr_png_base64: null,
    };
    addMockAudit(acct, 'qr_rotated', 'owner', acct.user.full_name);
    return acct.qr;
  },

  async sendTestAlert(): Promise<{ alert_event_id: string; status: string; contact_count: number }> {
    if (!USE_MOCKS) {
      return request<{ alert_event_id: string; status: string; contact_count: number }>(
        '/emergency/test-alert',
        { method: 'POST' }
      );
    }
    const acct = getMockAccount();
    addMockAudit(acct, 'emergency_scan_alert', 'owner', acct.user.full_name, {
      status: 'sent',
      contacts: acct.contacts.length,
    });
    return { alert_event_id: `test-${Date.now()}`, status: 'sent', contact_count: acct.contacts.length };
  },

  async listEmergencySuggestions(): Promise<EmergencySuggestion[]> {
    if (!USE_MOCKS) return request<EmergencySuggestion[]>('/emergency/suggestions');
    return getMockAccount().suggestions;
  },

  async approveEmergencySuggestion(id: string): Promise<{ id: string; status: string }> {
    if (!USE_MOCKS) {
      return request<{ id: string; status: string }>(`/emergency/suggestions/${id}/approve`, {
        method: 'POST',
      });
    }
    const acct = getMockAccount();
    const sug = acct.suggestions.find((s) => s.id === id);
    if (!sug) throw new ApiError(404, 'Not found');
    if (sug.kind === 'add_medication') {
      acct.emergencyProfile.critical_medications.push({
        name: sug.payload.name,
        dose: sug.payload.dose,
      });
    } else if (sug.kind === 'add_condition') {
      acct.emergencyProfile.conditions.push({
        label: sug.payload.label,
        guidance_key: sug.payload.guidance_key || null,
      });
    }
    acct.suggestions = acct.suggestions.filter((s) => s.id !== id);
    addMockAudit(acct, 'suggestion_approved', 'owner', acct.user.full_name, { kind: sug.kind });
    return { id, status: 'approved' };
  },

  async dismissEmergencySuggestion(id: string): Promise<{ id: string; status: string }> {
    if (!USE_MOCKS) {
      return request<{ id: string; status: string }>(`/emergency/suggestions/${id}/dismiss`, {
        method: 'POST',
      });
    }
    const acct = getMockAccount();
    const sug = acct.suggestions.find((s) => s.id === id);
    acct.suggestions = acct.suggestions.filter((s) => s.id !== id);
    addMockAudit(acct, 'suggestion_dismissed', 'owner', acct.user.full_name, { kind: sug?.kind || 'unknown' });
    return { id, status: 'dismissed' };
  },

  // Public Emergency (NO location, NO tracking, NO hospitals map)
  async getPublicEmergency(token: string): Promise<PublicEmergencyPayload> {
    if (!USE_MOCKS) {
      return request<PublicEmergencyPayload>(`/public/emergency/${token}`, { isPublic: true });
    }
    const acct = findAccountByQrToken(token);
    if (!acct) throw new ApiError(404, 'Not found');
    addMockAudit(acct, 'emergency_viewed', 'public_qr', 'Emergency QR');
    return buildPublicEmergencyPayload(acct);
  },

  async triggerPublicScan(token: string): Promise<PublicScanResponse> {
    if (!USE_MOCKS) {
      return request<PublicScanResponse>(`/public/emergency/${token}/scan`, {
        method: 'POST',
        isPublic: true,
      });
    }
    const acct = findAccountByQrToken(token);
    if (!acct) throw new ApiError(404, 'Not found');
    const eventId = `evt-${Date.now()}`;
    let status: PublicScanResponse['status'] = 'sent';
    if (!acct.emergencyProfile.notify_on_scan) status = 'disabled';
    else if (acct.contacts.length === 0) status = 'no_contacts';

    acct.qr.scan_count += 1;
    acct.qr.last_scanned_at = new Date().toISOString();
    addMockAudit(acct, 'emergency_scan_alert', 'public_qr', 'Emergency QR', {
      status,
      contacts: acct.contacts.length,
    });
    return {
      alert_event_id: eventId,
      status,
      notified_at: new Date().toISOString(),
      contact_count: acct.contacts.length,
    };
  },

  async retryPublicAlert(token: string, _alertEventId?: string): Promise<PublicScanResponse> {
    if (!USE_MOCKS) {
      return request<PublicScanResponse>(`/public/emergency/${token}/retry-alert`, {
        method: 'POST',
        isPublic: true,
      });
    }
    return api.triggerPublicScan(token);
  },

  // Sharing
  async createShareLink(body: {
    label: string;
    record_ids: string[];
    expires_in_hours: 24 | 168 | 720;
  }): Promise<{ id: string; url: string }> {
    if (!USE_MOCKS) {
      return request<{ id: string; url: string }>('/shares', {
        method: 'POST',
        body: JSON.stringify(body),
      });
    }
    const acct = getMockAccount();
    const id = `share-${Date.now()}`;
    const token = `share-${Math.random().toString(36).slice(2, 12)}`;
    const expiresAt = new Date(Date.now() + body.expires_in_hours * 3600 * 1000).toISOString();
    acct.shares.unshift({
      id,
      token,
      label: body.label || 'Doctor share link',
      record_count: body.record_ids.length,
      record_ids: body.record_ids,
      created_at: new Date().toISOString(),
      expires_at: expiresAt,
      view_count: 0,
      status: 'active',
    });
    addMockAudit(acct, 'share_created', 'owner', acct.user.full_name, {
      record_count: body.record_ids.length,
      expires_in_hours: body.expires_in_hours,
    });
    return { id, url: `${window.location.origin}/s/${token}` };
  },

  async listShares(): Promise<ShareLinkItem[]> {
    if (!USE_MOCKS) return request<ShareLinkItem[]>('/shares');
    return getMockAccount().shares.map(({ token: _t, record_ids: _r, ...rest }) => rest);
  },

  async revokeShare(id: string): Promise<void> {
    if (!USE_MOCKS) return request<void>(`/shares/${id}`, { method: 'DELETE' });
    const acct = getMockAccount();
    const s = acct.shares.find((item) => item.id === id);
    if (s) s.status = 'revoked';
    addMockAudit(acct, 'share_revoked', 'owner', acct.user.full_name, { share_id: id });
  },

  async getPublicShare(token: string): Promise<PublicSharePayload> {
    if (!USE_MOCKS) {
      return request<PublicSharePayload>(`/public/share/${token}`, { isPublic: true });
    }
    const match = findShareByToken(token);
    if (!match) throw new ApiError(404, 'Not found');
    const { acct, share } = match;
    if (share.status !== 'active' || new Date(share.expires_at).getTime() < Date.now()) {
      addMockAudit(acct, 'share_denied', 'doctor_link', share.label, { share_id: share.id }, 'denied');
      throw new ApiError(404, 'Not found');
    }
    share.view_count += 1;
    addMockAudit(acct, 'share_viewed', 'doctor_link', share.label, { share_id: share.id });
    return buildDemoSharePayload(acct, share.record_ids, share.expires_at);
  },

  // Audit
  async listAudit(params?: {
    event_type?: string;
    from?: string;
    to?: string;
    page?: number;
  }): Promise<PaginatedResponse<AuditLogItem>> {
    if (!USE_MOCKS) {
      const qs = new URLSearchParams();
      if (params?.event_type) qs.set('event_type', params.event_type);
      if (params?.from) qs.set('from', params.from);
      if (params?.to) qs.set('to', params.to);
      if (params?.page) qs.set('page', String(params.page));
      return request<PaginatedResponse<AuditLogItem>>(`/audit?${qs.toString()}`);
    }
    const acct = getMockAccount();
    const filtered = acct.audit.filter((a) => {
      if (params?.event_type && a.event_type !== params.event_type) return false;
      if (params?.from && a.created_at.slice(0, 10) < params.from) return false;
      if (params?.to && a.created_at.slice(0, 10) > params.to) return false;
      return true;
    });
    const page = params?.page || 1;
    const pageSize = 25;
    const start = (page - 1) * pageSize;
    return {
      items: filtered.slice(start, start + pageSize),
      total: filtered.length,
      page,
      page_size: pageSize,
    };
  },

  async exportAuditCsv(): Promise<void> {
    if (!USE_MOCKS) {
      const url = await fetchAuthenticatedBlobUrl('/audit/export.csv');
      const a = document.createElement('a');
      a.href = url;
      a.download = `prana-access-history-${new Date().toISOString().slice(0, 10)}.csv`;
      a.click();
      URL.revokeObjectURL(url);
      return;
    }
    const acct = getMockAccount();
    const esc = (v: unknown) => {
      const s = String(v ?? '');
      const safe = /^[=+\-@]/.test(s) ? `'${s}` : s;
      return `"${safe.replace(/"/g, '""')}"`;
    };
    const header = ['Time (UTC)', 'Event', 'Actor Type', 'Actor', 'Details', 'IP Prefix', 'Result'];
    const lines = [
      header.join(','),
      ...acct.audit.map((a) =>
        [
          esc(a.created_at),
          esc(a.event_type),
          esc(a.actor_type),
          esc(a.actor_label),
          esc(JSON.stringify(a.details)),
          esc(a.ip_prefix),
          esc(a.result),
        ].join(',')
      ),
    ];
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `prana-access-history-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  },
};
