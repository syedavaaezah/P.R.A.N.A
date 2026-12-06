// Types mirroring /spec/04_API.md (v4), /spec/03_DATA_AND_AUTH.md (v4),
// /spec/07_REMINDERS_INSIGHTS_LOCATION.md (v4), and Stage 9 Route Stubs.

export interface OnboardingState {
  document: boolean;
  profile: boolean;
  contact: boolean;
  qr: boolean;
  reminders: boolean;
}

export interface UserProfile {
  id: string;
  full_name: string;
  email: string;
  date_of_birth: string;
  age: number;
  phone?: string | null;
  onboarding: OnboardingState;
}

export interface AuthUserSummary {
  id: string;
  full_name: string;
  email: string;
  date_of_birth: string;
  phone?: string | null;
}

export interface AuthLoginResponse {
  access_token: string;
  expires_in: number;
  user: AuthUserSummary;
}

export interface AuthRegisterResponse {
  user: AuthUserSummary;
}

export interface MealTimes {
  breakfast: string;
  lunch: string;
  dinner: string;
  bedtime: string;
}

export interface UserSettings {
  timezone: string;
  meal_times: MealTimes;
  push_show_names: boolean;
  lab_stale_months: number;
}

export type DocumentType = 'prescription' | 'lab_report' | 'unknown';
export type DocumentUploadType = 'auto' | 'prescription' | 'lab_report' | 'handwritten';
export type DocumentStatus = 'processing' | 'needs_review' | 'confirmed' | 'failed';
export type OcrMethod = 'tesseract' | 'cloud_vision' | 'manual';

export interface PrecheckIssue {
  code: 'blurry' | 'dark' | 'glare' | 'small' | 'cut_off' | 'skewed';
  message: string;
}

export interface PrecheckResponse {
  ok: boolean;
  issues: PrecheckIssue[];
  tips: string[];
}

export interface DocumentListItem {
  id: string;
  filename: string;
  doc_type: DocumentType;
  status: DocumentStatus;
  uploaded_at: string;
  flagged_count: number;
  original_retained: boolean;
  ocr_method?: OcrMethod;
  is_handwritten?: boolean;
  failure_reason?: string | null;
  summary_title?: string;
}

export interface BoundingBox {
  page?: number;
  x?: number;
  y?: number;
  w?: number;
  h?: number;
}

export interface ExtractedField {
  value: string;
  raw?: string;
  text?: string;
  confidence: number | null;
  flagged: boolean;
  status?: 'extracted' | 'needs_review' | 'not_specified';
  suggestion?: string;
  box?: BoundingBox;
}

export interface PrescriptionReviewItem {
  item_id: string;
  kind: 'prescription_item';
  fields: {
    drug_name: ExtractedField;
    strength: ExtractedField;
    form?: ExtractedField;
    frequency: ExtractedField;
    duration: ExtractedField;
    timing: ExtractedField;
  };
}

export type LabFlag = 'normal' | 'low' | 'high' | 'critical' | 'unknown';

export interface LabReviewItem {
  item_id: string;
  test_name: ExtractedField;
  value: ExtractedField;
  unit: ExtractedField;
  ref_range: ExtractedField;
  flag: LabFlag;
}

export interface DocumentDetail {
  id: string;
  status: DocumentStatus;
  doc_type: DocumentType;
  page_count: number;
  ocr_method: OcrMethod;
  is_handwritten: boolean;
  original_retained: boolean;
  checked_all?: boolean;
  header: {
    record_date: ExtractedField;
    doctor_name?: ExtractedField;
    clinic_name?: ExtractedField;
    report_name?: ExtractedField;
    lab_name?: ExtractedField;
    sample_date?: ExtractedField;
  };
  items: PrescriptionReviewItem[];
  lab_items: LabReviewItem[];
  warnings: string[];
}

export type ReminderAnchor = 'breakfast' | 'lunch' | 'dinner' | 'bedtime' | 'custom';
export type ReminderRelation = 'before' | 'at' | 'after';

export interface ReminderTime {
  id?: string;
  anchor: ReminderAnchor;
  relation: ReminderRelation;
  offset_minutes: number;
  custom_time: string | null;
  days_of_week: number[] | null;
  enabled: boolean;
  resolved_time?: string;
}

export interface ReminderPlanInput {
  record_id?: string | null;
  drug_name: string;
  dose_text: string;
  start_date: string;
  end_date: string | null;
  as_needed: boolean;
  times: ReminderTime[];
}

export interface ReminderPlan extends ReminderPlanInput {
  id: string;
  active: boolean;
  source: 'prescription' | 'manual';
}

export type DoseStatus = 'pending' | 'taken' | 'skipped' | 'snoozed' | 'missed';

export interface TodayDose {
  dose_id: string;
  plan_id: string;
  drug_name: string;
  dose_text: string;
  label: string;
  scheduled_for: string;
  status: DoseStatus;
  snoozed_until: string | null;
}

export interface TodayRemindersResponse {
  doses: TodayDose[];
  as_needed: Array<{
    plan_id: string;
    drug_name: string;
    dose_text: string;
  }>;
}

export interface AdherenceStats {
  taken: number;
  due: number;
  days: number;
}

export interface ConfirmDocumentResponse {
  records: TimelineRecord[];
  reminder_defaults: ReminderPlanInput[];
  suggestions_created: number;
}

export interface TimelineRecord {
  id: string;
  document_id?: string;
  record_type: 'prescription_item' | 'lab_report';
  record_date: string | null;
  doctor_name: string | null;
  clinic_name: string | null;
  fields: Record<string, string>;
  lab_values?: Array<{
    test_name: string;
    test_key?: string | null;
    value_text: string;
    unit: string;
    ref_text: string;
    flag: LabFlag;
  }>;
  confirmed?: boolean;
  confirmed_at?: string;
  edited_by_user: boolean;
  original_retained: boolean;
  is_handwritten?: boolean;
  ocr_method?: OcrMethod;
}

export interface LabTestSummary {
  test_key: string;
  display_name: string;
  count: number;
  latest_value: number | string;
  latest_unit: string;
  latest_flag: LabFlag;
  latest_date: string;
  ref_low?: number | null;
  ref_high?: number | null;
}

export interface LabSeriesPoint {
  date: string;
  value: number;
  flag: LabFlag;
  document_id?: string;
}

export interface LabTestSeries {
  test_key: string;
  display_name: string;
  unit: string;
  ref_low: number | null;
  ref_high: number | null;
  ref_label?: string;
  latest?: { value: number; date: string; flag: LabFlag };
  previous?: { value: number; date: string } | null;
  delta?: number | null;
  points: LabSeriesPoint[];
}

export interface LabReportSummary {
  document_id: string;
  date: string;
  report_name: string;
  key_tests: Array<{ name: string; value: string; unit: string; flag?: LabFlag }>;
  status: string;
}

export interface HomeSummary {
  counts: {
    documents: number;
    confirmed_records: number;
    needs_review: number;
  };
  lab_overview: {
    within_range: number;
    out_of_range: number;
    tests_with_history: number;
  };
  readiness: {
    profile: boolean;
    contact: boolean;
    qr: boolean;
    medications: boolean;
    done: number;
    total: number;
  };
  pending_suggestions: number;
}

export interface InsightItem {
  id: string;
  severity: 'info' | 'attention';
  text: string;
  link: string;
}

export interface GuidanceConditionMeta {
  key: string;
  display_name: string;
  headline: string;
  available: boolean;
}

export interface GuidanceConditionDetail {
  key: string;
  display_name: string;
  headline?: string;
  look_for: string;
  do: string[];
  dont: string[];
  call_108_if: string[];
  reviewed: boolean;
}

export interface EmergencyConditionEntry {
  label: string;
  guidance_key: string | null;
}

export interface EmergencyMedicationEntry {
  name: string;
  dose: string;
}

export interface EmergencyProfile {
  blood_group: string;
  allergies: string[];
  conditions: EmergencyConditionEntry[];
  headline_condition_key: string | null;
  critical_medications: EmergencyMedicationEntry[];
  notes: string;
  notify_on_scan: boolean;
  profile_updated_at?: string | null;
}

export interface EmergencyContact {
  id: string;
  name: string;
  relation: string;
  email: string;
  phone: string | null;
  telegram_chat_id: string | null;
  position: number;
}

export interface EmergencyQrInfo {
  active: boolean;
  created_at: string | null;
  last_scanned_at: string | null;
  scan_count: number;
  url: string | null;
  qr_png_base64: string | null;
}

export interface EmergencySuggestion {
  id: string;
  kind: 'add_medication' | 'remove_medication' | 'add_condition';
  payload: Record<string, string>;
  reason: string;
  created_at: string;
}

export interface PublicEmergencyPayload {
  first_name: string;
  surname_initial: string;
  age: number;
  blood_group: string;
  blood_group_note: string;
  headline: {
    key: string;
    title: string;
    text: string;
  } | null;
  allergies: string[];
  conditions: EmergencyConditionEntry[];
  medications: EmergencyMedicationEntry[];
  guidance: GuidanceConditionDetail[];
  contacts: Array<{
    name: string;
    relation: string;
    phone: string | null;
  }>;
  notes: string;
  emergency_numbers: {
    general: string;
    ambulance: string;
  };
  updated_at: string;
  entered_by: string;
}

export type ScanAlertStatus =
  | 'sent'
  | 'partial'
  | 'failed'
  | 'cooldown'
  | 'suppressed_cooldown'
  | 'disabled'
  | 'no_contacts';

export interface PublicScanResponse {
  alert_event_id: string;
  status: ScanAlertStatus;
  notified_at: string;
  contact_count: number;
}

export type ShareStatus = 'active' | 'expired' | 'revoked';

export interface ShareLinkItem {
  id: string;
  label: string;
  record_count: number;
  created_at: string;
  expires_at: string;
  view_count: number;
  status: ShareStatus;
}

export interface PublicSharePayload {
  first_name: string;
  age: number;
  expires_at: string;
  records: TimelineRecord[];
  lab_series: LabTestSeries[];
}

export type AuditActorType = 'owner' | 'public_qr' | 'doctor_link' | 'system';
export type AuditResult = 'success' | 'denied' | 'error';

export interface AuditLogItem {
  id: string;
  created_at: string;
  event_type: string;
  actor_type: AuditActorType;
  actor_label: string;
  details: Record<string, unknown>;
  ip_prefix: string;
  result: AuditResult;
}

export interface PaginatedResponse<T> {
  items: T[];
  total: number;
  page: number;
  page_size: number;
}
