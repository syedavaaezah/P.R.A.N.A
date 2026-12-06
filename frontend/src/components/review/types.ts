/** TypeScript contracts mirroring spec/04_API.md for Documents Review & Assisted Manual Entry. */

export type DocType = 'prescription' | 'lab_report' | 'unknown';
export type DocumentStatus = 'processing' | 'needs_review' | 'confirmed' | 'failed';
export type OcrMethod = 'tesseract' | 'cloud_vision' | 'manual';
export type LabFlag = 'normal' | 'low' | 'high' | 'critical' | 'unknown';

export interface NormalizedBox {
  page?: number | null;
  x?: number | null;
  y?: number | null;
  w?: number | null;
  h?: number | null;
}

export interface OcrFieldValue {
  value: string;
  raw?: string | null;
  text?: string | null;
  confidence: number | null;
  flagged: boolean;
  status?: 'extracted' | 'needs_review' | 'not_specified';
  suggestion?: string | null;
  box: NormalizedBox;
}

export interface OcrHeader {
  record_date: OcrFieldValue;
  doctor_name: OcrFieldValue;
  clinic_name: OcrFieldValue;
}

export interface OcrPrescriptionFields {
  drug_name: OcrFieldValue;
  strength: OcrFieldValue;
  frequency: OcrFieldValue;
  duration: OcrFieldValue;
  timing: OcrFieldValue;
}

export interface OcrPrescriptionItem {
  item_id: string;
  kind: 'prescription_item';
  fields: OcrPrescriptionFields;
}

export interface OcrLabItem {
  item_id: string;
  test_name: OcrFieldValue;
  value: OcrFieldValue;
  unit: OcrFieldValue;
  ref_range: OcrFieldValue;
  flag: LabFlag | string;
}

export interface DocumentDetailResponse {
  id: string;
  status: DocumentStatus | string;
  doc_type: DocType | string;
  page_count: number;
  ocr_method: OcrMethod | string;
  is_handwritten: boolean;
  header: OcrHeader;
  items: OcrPrescriptionItem[];
  lab_items: OcrLabItem[];
  warnings: string[];
}

export interface DocumentConfirmRequest extends DocumentDetailResponse {
  checked_all?: boolean | null;
}

export interface ReminderTimeOut {
  id: string;
  anchor: 'breakfast' | 'lunch' | 'dinner' | 'bedtime' | 'custom';
  relation: 'before' | 'at' | 'after';
  offset_minutes: number;
  custom_time: string | null;
  days_of_week: number[] | null;
  enabled: boolean;
  resolved_time: string;
}

export interface ReminderDefaultItem {
  record_id: string;
  drug_name: string;
  dose_text: string;
  start_date: string;
  end_date: string | null;
  as_needed: boolean;
  times: ReminderTimeOut[];
}

export interface ConfirmedRecordSummary {
  id: string;
  record_type: string;
  record_date: string | None;
}

export interface DocumentConfirmResponse {
  records: ConfirmedRecordSummary[];
  reminder_defaults: ReminderDefaultItem[];
  suggestions_created: number;
}

export interface ActiveOverlayField {
  key: string;
  label: string;
  flagged: boolean;
  box: NormalizedBox;
}
