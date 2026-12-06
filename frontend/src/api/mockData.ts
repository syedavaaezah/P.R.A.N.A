import type {
  AdherenceStats,
  AuditLogItem,
  DocumentDetail,
  DocumentListItem,
  EmergencyContact,
  EmergencyProfile,
  EmergencyQrInfo,
  EmergencySuggestion,
  LabReportSummary,
  LabTestSeries,
  LabTestSummary,
  PublicEmergencyPayload,
  PublicSharePayload,
  ReminderPlan,
  ShareLinkItem,
  TimelineRecord,
  TodayDose,
  UserProfile,
  UserSettings,
} from './types';
import { FIRST_AID_GUIDANCE } from './firstAidGuidance';

export const COMMON_DRUGS = [
  'Metformin',
  'Glimepiride',
  'Telmisartan',
  'Amlodipine',
  'Atorvastatin',
  'Pantoprazole',
  'Paracetamol',
  'Azithromycin',
  'Amoxicillin + Clavulanate',
  'Cetirizine',
  'Levothyroxine',
  'Levetiracetam',
  'Aspirin',
  'Clopidogrel',
  'Rosuvastatin',
  'Salbutamol',
  'Budesonide',
  'Vitamin D3',
];

function makeHandwrittenPrescriptionSvg(
  clinic: string,
  doctor: string,
  date: string,
  meds: Array<{ name: string; dose: string; freq: string; dur: string; note?: string }>
): string {
  const hwFont = "'Segoe Script', 'Bradley Hand', 'Brush Script MT', 'Comic Sans MS', cursive";
  const rows = meds
    .map(
      (m, i) => `
    <g transform="translate(86, ${258 + i * 138}) rotate(${i % 2 === 0 ? -0.6 : 0.4})">
      <text x="0" y="0" font-family="${hwFont}" font-size="25" fill="#1F2937" letter-spacing="0.3">${m.name}  ${m.dose}</text>
      <text x="12" y="42" font-family="${hwFont}" font-size="23" fill="#1E293B" letter-spacing="1.2">${m.freq}</text>
      <text x="32" y="84" font-family="${hwFont}" font-size="22" fill="#334155">${m.dur}${m.note ? `  (${m.note})` : ''}</text>
    </g>`
    )
    .join('');

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="820" viewBox="0 0 600 820">
    <defs>
      <linearGradient id="paperGrad" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="#F7F5F0"/>
        <stop offset="55%" stop-color="#EEEAE2"/>
        <stop offset="100%" stop-color="#E5E0D6"/>
      </linearGradient>
      <filter id="paperShadow" x="-5%" y="-5%" width="110%" height="110%">
        <feDropShadow dx="0" dy="4" stdDeviation="6" flood-color="#0F172A" flood-opacity="0.16"/>
      </filter>
    </defs>
    <rect width="600" height="820" fill="#D6D3CD"/>
    <rect x="22" y="18" width="556" height="784" rx="4" fill="url(#paperGrad)" filter="url(#paperShadow)"/>
    <!-- Subtle ruled paper creases -->
    <line x1="22" y1="420" x2="578" y2="418" stroke="#D4CFC4" stroke-width="1" opacity="0.55"/>
    <line x1="22" y1="620" x2="578" y2="622" stroke="#D4CFC4" stroke-width="1" opacity="0.45"/>

    <!-- Clinic Emblem & Header -->
    <g transform="translate(56, 48)">
      <rect x="0" y="0" width="38" height="36" rx="7" fill="#0E7490"/>
      <path d="M19 9v18M10 18h18" stroke="#FFFFFF" stroke-width="3.5" stroke-linecap="round"/>
      <circle cx="28" cy="10" r="3.5" fill="#F59E0B"/>
      <text x="48" y="26" font-family="Inter, Arial, sans-serif" font-size="22" font-weight="800" fill="#0E7490">${clinic}</text>
      <text x="48" y="45" font-family="Inter, Arial, sans-serif" font-size="12" fill="#475569">${doctor} · Date: ${date}</text>
    </g>
    <text x="536" y="88" text-anchor="end" font-family="Inter, Arial, sans-serif" font-size="24" font-weight="700" fill="#1E293B">Prescription</text>
    <line x1="48" y1="145" x2="552" y2="145" stroke="#94A3B8" stroke-width="1.5"/>

    <!-- Handwritten Rx Mark -->
    <text x="56" y="198" font-family="${hwFont}" font-size="30" font-weight="700" fill="#0F172A">Rx</text>

    ${rows}

    <!-- Handwritten Doctor Signature Flourish -->
    <g transform="translate(360, 680)">
      <path d="M8 46 C 18 12, 34 62, 46 34 C 52 18, 62 48, 76 32 C 88 20, 96 42, 114 28 C 128 18, 138 36, 158 22" fill="none" stroke="#1E293B" stroke-width="2.4" stroke-linecap="round"/>
      <path d="M4 54 C 48 48, 108 38, 174 26" fill="none" stroke="#1E293B" stroke-width="2" stroke-linecap="round"/>
      <text x="18" y="76" font-family="Inter, Arial, sans-serif" font-size="11" fill="#475569">${doctor}</text>
    </g>
  </svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

function makePrintedLabSvg(
  labName: string,
  reportTitle: string,
  date: string,
  rows: Array<{ test: string; val: string; unit: string; ref: string; flag?: string }>
): string {
  const rowSvg = rows
    .map(
      (r, i) => `
    <g transform="translate(44, ${215 + i * 54})">
      <text x="0" y="0" font-family="Inter, Arial, sans-serif" font-size="14" font-weight="600" fill="#0F172A">${r.test}</text>
      <text x="210" y="0" font-family="Inter, Arial, sans-serif" font-size="14" font-weight="700" fill="${r.flag && r.flag !== 'normal' ? '#D97706' : '#0F172A'}">${r.val}</text>
      <text x="295" y="0" font-family="Inter, Arial, sans-serif" font-size="13" fill="#475569">${r.unit}</text>
      <text x="395" y="0" font-family="Inter, Arial, sans-serif" font-size="13" fill="#64748B">${r.ref}</text>
      <line x1="0" y1="22" x2="512" y2="22" stroke="#E2E8F0" stroke-width="1"/>
    </g>`
    )
    .join('');

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="780" viewBox="0 0 600 780">
    <rect width="600" height="780" fill="#FFFFFF"/>
    <rect x="20" y="20" width="560" height="740" rx="8" fill="#FFFFFF" stroke="#CBD5E1" stroke-width="2"/>
    <rect x="20" y="20" width="560" height="86" rx="8" fill="#0E7490"/>
    <text x="44" y="56" font-family="Inter, Arial, sans-serif" font-size="20" font-weight="700" fill="#FFFFFF">${labName}</text>
    <text x="44" y="80" font-family="Inter, Arial, sans-serif" font-size="13" fill="#ECFEFF">${reportTitle}  ·  Sample Date: ${date}</text>
    <text x="44" y="156" font-family="Inter, Arial, sans-serif" font-size="13" font-weight="700" fill="#475569">TEST NAME</text>
    <text x="254" y="156" font-family="Inter, Arial, sans-serif" font-size="13" font-weight="700" fill="#475569">RESULT</text>
    <text x="339" y="156" font-family="Inter, Arial, sans-serif" font-size="13" font-weight="700" fill="#475569">UNIT</text>
    <text x="439" y="156" font-family="Inter, Arial, sans-serif" font-size="13" font-weight="700" fill="#475569">REF RANGE</text>
    <line x1="44" y1="170" x2="556" y2="170" stroke="#94A3B8" stroke-width="1.5"/>
    ${rowSvg}
    <text x="44" y="720" font-family="Inter, Arial, sans-serif" font-size="12" fill="#64748B">Authorized Diagnostic Laboratory Report</text>
  </svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

export const DEMO_USERS: Record<
  string,
  {
    password: string;
    user: UserProfile;
    settings: UserSettings;
    documents: DocumentListItem[];
    documentDetails: Record<string, DocumentDetail>;
    documentPreviews: Record<string, string>;
    records: TimelineRecord[];
    labSeries: Record<string, LabTestSeries>;
    labReports: LabReportSummary[];
    reminderPlans: ReminderPlan[];
    todayDoses: TodayDose[];
    adherence: AdherenceStats;
    emergencyProfile: EmergencyProfile;
    contacts: EmergencyContact[];
    qr: EmergencyQrInfo & { token: string };
    suggestions: EmergencySuggestion[];
    shares: Array<ShareLinkItem & { token: string; record_ids: string[] }>;
    audit: AuditLogItem[];
  }
> = {
  'demo.rohan@example.com': {
    password: 'Demo@Prana2026!',
    user: {
      id: 'user-rohan',
      full_name: 'Rohan Verma',
      email: 'demo.rohan@example.com',
      date_of_birth: '1992-03-14',
      age: 34,
      phone: '+91 90000 00001',
      onboarding: {
        document: true,
        profile: true,
        contact: true,
        qr: true,
        reminders: true,
      },
    },
    settings: {
      timezone: 'Asia/Kolkata',
      meal_times: { breakfast: '08:00', lunch: '13:00', dinner: '20:00', bedtime: '22:00' },
      push_show_names: false,
      lab_stale_months: 6,
    },
    documents: [
      {
        id: 'doc-lab-review-1',
        filename: 'thyrocare_cbc_lipid_dec2026.pdf',
        doc_type: 'lab_report',
        status: 'needs_review',
        uploaded_at: '2026-12-01T10:20:00Z',
        flagged_count: 3,
        original_retained: true,
        ocr_method: 'tesseract',
        is_handwritten: false,
        summary_title: 'Thyrocare CBC & Lipid Panel — 01 Dec 2026',
      },
      {
        id: 'doc-review-1',
        filename: 'city_clinic_rx_nov2026.jpg',
        doc_type: 'prescription',
        status: 'needs_review',
        uploaded_at: '2026-11-28T09:15:00Z',
        flagged_count: 3,
        original_retained: true,
        ocr_method: 'cloud_vision',
        is_handwritten: true,
        summary_title: 'City Clinic Prescription — 28 Nov 2026',
      },
      {
        id: 'doc-hw-1',
        filename: 'apollo_handwritten_rx_oct2026.jpg',
        doc_type: 'prescription',
        status: 'confirmed',
        uploaded_at: '2026-10-22T15:10:00Z',
        flagged_count: 0,
        original_retained: true,
        ocr_method: 'cloud_vision',
        is_handwritten: true,
        summary_title: 'Apollo Handwritten Prescription — 22 Oct 2026',
      },
      {
        id: 'doc-lab-5',
        filename: 'metropolis_panel_nov2026.pdf',
        doc_type: 'lab_report',
        status: 'confirmed',
        uploaded_at: '2026-11-18T11:30:00Z',
        flagged_count: 0,
        original_retained: true,
        ocr_method: 'tesseract',
        is_handwritten: false,
        summary_title: 'Diabetes & Metabolic Panel — 18 Nov 2026',
      },
      {
        id: 'doc-rx-1',
        filename: 'apollo_rx_oct2026.jpg',
        doc_type: 'prescription',
        status: 'confirmed',
        uploaded_at: '2026-10-14T10:05:00Z',
        flagged_count: 0,
        original_retained: true,
        ocr_method: 'cloud_vision',
        is_handwritten: true,
        summary_title: 'Apollo Hospitals Prescription — 14 Oct 2026',
      },
      {
        id: 'doc-lab-4',
        filename: 'metropolis_panel_aug2026.pdf',
        doc_type: 'lab_report',
        status: 'confirmed',
        uploaded_at: '2026-08-20T08:40:00Z',
        flagged_count: 0,
        original_retained: true,
        ocr_method: 'tesseract',
        is_handwritten: false,
        summary_title: 'Comprehensive Blood Panel — 20 Aug 2026',
      },
      {
        id: 'doc-rx-2',
        filename: 'care_clinic_rx_jul2026.jpg',
        doc_type: 'prescription',
        status: 'confirmed',
        uploaded_at: '2026-07-05T14:20:00Z',
        flagged_count: 0,
        original_retained: true,
        ocr_method: 'cloud_vision',
        is_handwritten: true,
        summary_title: 'Care Clinic Prescription — 05 Jul 2026',
      },
      {
        id: 'doc-lab-3',
        filename: 'lal_pathlabs_metabolic_may2026.pdf',
        doc_type: 'lab_report',
        status: 'confirmed',
        uploaded_at: '2026-05-12T09:15:00Z',
        flagged_count: 0,
        original_retained: true,
        ocr_method: 'tesseract',
        is_handwritten: false,
        summary_title: 'Quarterly Metabolic Panel — 12 May 2026',
      },
      {
        id: 'doc-lab-2',
        filename: 'apollo_blood_chem_feb2026.pdf',
        doc_type: 'lab_report',
        status: 'confirmed',
        uploaded_at: '2026-02-22T09:10:00Z',
        flagged_count: 0,
        original_retained: true,
        ocr_method: 'tesseract',
        is_handwritten: false,
        summary_title: 'Blood Chemistry Panel — 22 Feb 2026',
      },
      {
        id: 'doc-lab-1',
        filename: 'metropolis_baseline_dec2025.pdf',
        doc_type: 'lab_report',
        status: 'confirmed',
        uploaded_at: '2025-12-10T08:50:00Z',
        flagged_count: 0,
        original_retained: true,
        ocr_method: 'tesseract',
        is_handwritten: false,
        summary_title: 'Baseline Health Panel — 10 Dec 2025',
      },
    ],
    documentPreviews: {
      'doc-lab-review-1': makePrintedLabSvg('Thyrocare Labs', 'CBC & Lipid Panel', '01 Dec 2026', [
        { test: 'HbA1c', val: '6.6', unit: '%', ref: '4.0 - 5.6', flag: 'high' },
        { test: 'Haemoglobin', val: '14.2', unit: 'g/dL', ref: '13.0 - 17.0', flag: 'normal' },
        { test: 'Fasting Glucose', val: '116', unit: 'mg/dL', ref: '70 - 100', flag: 'high' },
        { test: 'LDL Cholesterol', val: '94', unit: 'mg/dL', ref: '< 100', flag: 'normal' },
      ]),
      'doc-review-1': makeHandwrittenPrescriptionSvg(
        'City Health Clinic',
        'Dr. S. Rao',
        '28 Nov 2026',
        [
          { name: 'Metformin', dose: '500 mg', freq: '1 - 0 - 1', dur: 'for 30 days', note: 'after food' },
          { name: 'Telmisartan', dose: '40 mg', freq: '1 - 0 - 0', dur: 'for 30 days', note: 'morning' },
          { name: 'Glimepiride', dose: '2 mg', freq: '1 - 0 - 0', dur: 'for 15 days', note: 'before breakfast' },
        ]
      ),
      'doc-hw-1': makeHandwrittenPrescriptionSvg(
        'Apollo Hospitals',
        'Dr. M. Krishnan',
        '22 Oct 2026',
        [
          { name: 'Pantoprazole', dose: '40 mg', freq: '1 - 0 - 0', dur: 'for 14 days', note: 'before breakfast' },
        ]
      ),
      'doc-rx-1': makeHandwrittenPrescriptionSvg(
        'Apollo Hospitals',
        'Dr. Anjali Menon',
        '14 Oct 2026',
        [
          { name: 'Metformin', dose: '500 mg', freq: '1 - 0 - 1', dur: 'for 30 days', note: 'after food' },
          { name: 'Telmisartan', dose: '40 mg', freq: '1 - 0 - 0', dur: 'for 30 days', note: 'after breakfast' },
          { name: 'Vitamin D3', dose: '1000 IU', freq: 'SOS', dur: 'as needed', note: 'with lunch' },
        ]
      ),
      'doc-rx-2': makeHandwrittenPrescriptionSvg(
        'Care Clinic',
        'Dr. Vikram Sethi',
        '05 Jul 2026',
        [
          { name: 'Atorvastatin', dose: '10 mg', freq: '0 - 0 - 1', dur: 'for 60 days', note: 'at bedtime' },
        ]
      ),
      'doc-lab-5': makePrintedLabSvg('Metropolis Diagnostics', 'Diabetes & Metabolic Panel', '18 Nov 2026', [
        { test: 'HbA1c', val: '6.8', unit: '%', ref: '4.0 - 5.6', flag: 'high' },
        { test: 'Haemoglobin', val: '14.0', unit: 'g/dL', ref: '13.0 - 17.0', flag: 'normal' },
        { test: 'Fasting Glucose', val: '121', unit: 'mg/dL', ref: '70 - 100', flag: 'high' },
        { test: 'LDL Cholesterol', val: '98', unit: 'mg/dL', ref: '< 100', flag: 'normal' },
        { test: 'Creatinine', val: '1.0', unit: 'mg/dL', ref: '0.7 - 1.3', flag: 'normal' },
      ]),
      'doc-lab-4': makePrintedLabSvg('Metropolis Diagnostics', 'Comprehensive Blood Panel', '20 Aug 2026', [
        { test: 'HbA1c', val: '7.1', unit: '%', ref: '4.0 - 5.6', flag: 'high' },
        { test: 'Haemoglobin', val: '13.8', unit: 'g/dL', ref: '13.0 - 17.0', flag: 'normal' },
        { test: 'Fasting Glucose', val: '128', unit: 'mg/dL', ref: '70 - 100', flag: 'high' },
        { test: 'LDL Cholesterol', val: '109', unit: 'mg/dL', ref: '< 100', flag: 'high' },
        { test: 'Creatinine', val: '0.9', unit: 'mg/dL', ref: '0.7 - 1.3', flag: 'normal' },
      ]),
      'doc-lab-3': makePrintedLabSvg('Dr. Lal PathLabs', 'Quarterly Metabolic Panel', '12 May 2026', [
        { test: 'HbA1c', val: '7.4', unit: '%', ref: '4.0 - 5.6', flag: 'high' },
        { test: 'Haemoglobin', val: '13.1', unit: 'g/dL', ref: '13.0 - 17.0', flag: 'normal' },
        { test: 'Fasting Glucose', val: '139', unit: 'mg/dL', ref: '70 - 100', flag: 'high' },
        { test: 'LDL Cholesterol', val: '118', unit: 'mg/dL', ref: '< 100', flag: 'high' },
        { test: 'Creatinine', val: '1.0', unit: 'mg/dL', ref: '0.7 - 1.3', flag: 'normal' },
      ]),
      'doc-lab-2': makePrintedLabSvg('Apollo Diagnostics', 'Blood Chemistry Panel', '22 Feb 2026', [
        { test: 'HbA1c', val: '7.8', unit: '%', ref: '4.0 - 5.6', flag: 'high' },
        { test: 'Haemoglobin', val: '12.9', unit: 'g/dL', ref: '13.0 - 17.0', flag: 'low' },
        { test: 'Fasting Glucose', val: '148', unit: 'mg/dL', ref: '70 - 100', flag: 'high' },
        { test: 'LDL Cholesterol', val: '131', unit: 'mg/dL', ref: '< 100', flag: 'high' },
        { test: 'Creatinine', val: '0.9', unit: 'mg/dL', ref: '0.7 - 1.3', flag: 'normal' },
      ]),
      'doc-lab-1': makePrintedLabSvg('Metropolis Diagnostics', 'Baseline Health Panel', '10 Dec 2025', [
        { test: 'HbA1c', val: '8.1', unit: '%', ref: '4.0 - 5.6', flag: 'high' },
        { test: 'Haemoglobin', val: '12.6', unit: 'g/dL', ref: '13.0 - 17.0', flag: 'low' },
        { test: 'Fasting Glucose', val: '156', unit: 'mg/dL', ref: '70 - 100', flag: 'high' },
        { test: 'LDL Cholesterol', val: '142', unit: 'mg/dL', ref: '< 100', flag: 'high' },
        { test: 'Creatinine', val: '0.9', unit: 'mg/dL', ref: '0.7 - 1.3', flag: 'normal' },
      ]),
    },
    documentDetails: {
      'doc-lab-review-1': {
        id: 'doc-lab-review-1',
        status: 'needs_review',
        doc_type: 'lab_report',
        page_count: 1,
        ocr_method: 'tesseract',
        is_handwritten: false,
        original_retained: true,
        header: {
          record_date: {
            value: '2026-12-01',
            confidence: 0.96,
            flagged: false,
          },
          report_name: {
            value: 'CBC & Lipid Panel',
            confidence: 0.94,
            flagged: false,
          },
          lab_name: {
            value: 'Thyrocare Labs',
            confidence: 0.95,
            flagged: false,
          },
        },
        items: [],
        lab_items: [
          {
            item_id: 'rohan-rev-lab-1',
            test_name: { value: 'HbA1c', confidence: 0.97, flagged: false },
            value: {
              value: '6.6',
              confidence: 0.72,
              flagged: true,
              box: { page: 1, x: 0.41, y: 0.255, w: 0.12, h: 0.032 },
            },
            unit: { value: '%', confidence: 0.95, flagged: false },
            ref_range: { value: '4.0 - 5.6', confidence: 0.92, flagged: false },
            flag: 'high',
          },
          {
            item_id: 'rohan-rev-lab-2',
            test_name: { value: 'Haemoglobin', confidence: 0.96, flagged: false },
            value: { value: '14.2', confidence: 0.94, flagged: false },
            unit: { value: 'g/dL', confidence: 0.95, flagged: false },
            ref_range: { value: '13.0 - 17.0', confidence: 0.93, flagged: false },
            flag: 'normal',
          },
          {
            item_id: 'rohan-rev-lab-3',
            test_name: { value: 'Fasting Glucose', confidence: 0.94, flagged: false },
            value: {
              value: '116',
              confidence: 0.69,
              flagged: true,
              box: { page: 1, x: 0.41, y: 0.394, w: 0.12, h: 0.032 },
            },
            unit: { value: 'mg/dL', confidence: 0.93, flagged: false },
            ref_range: { value: '70 - 100', confidence: 0.91, flagged: false },
            flag: 'high',
          },
          {
            item_id: 'rohan-rev-lab-4',
            test_name: { value: 'LDL Cholesterol', confidence: 0.93, flagged: false },
            value: { value: '94', confidence: 0.92, flagged: false },
            unit: { value: 'mg/dL', confidence: 0.95, flagged: false },
            ref_range: {
              value: '< 100',
              confidence: 0.71,
              flagged: true,
              box: { page: 1, x: 0.72, y: 0.463, w: 0.2, h: 0.032 },
            },
            flag: 'normal',
          },
        ],
        warnings: ['3 lab fields have lower OCR confidence. Please verify the amber values before confirming.'],
      },
      'doc-review-1': {
        id: 'doc-review-1',
        status: 'needs_review',
        doc_type: 'prescription',
        page_count: 1,
        ocr_method: 'cloud_vision',
        is_handwritten: true,
        original_retained: true,
        header: {
          record_date: {
            value: '2026-11-28',
            confidence: 0.78,
            flagged: true,
            box: { page: 1, x: 0.65, y: 0.09, w: 0.25, h: 0.04 },
          },
          doctor_name: {
            value: 'Dr. S. Rao',
            confidence: 0.76,
            flagged: true,
            box: { page: 1, x: 0.17, y: 0.09, w: 0.28, h: 0.04 },
          },
          clinic_name: {
            value: 'City Health Clinic',
            confidence: 0.79,
            flagged: true,
            box: { page: 1, x: 0.17, y: 0.05, w: 0.34, h: 0.04 },
          },
        },
        items: [
          {
            item_id: 'tmp-1',
            kind: 'prescription_item',
            fields: {
              drug_name: {
                value: 'Metformln',
                raw: 'Metformln',
                confidence: 0.71,
                flagged: true,
                suggestion: 'Metformin',
                box: { page: 1, x: 0.14, y: 0.29, w: 0.28, h: 0.04 },
              },
              strength: {
                value: '500 mg',
                confidence: 0.78,
                flagged: true,
                box: { page: 1, x: 0.43, y: 0.29, w: 0.15, h: 0.04 },
              },
              frequency: {
                value: '1-0-1',
                text: 'Twice daily',
                confidence: 0.76,
                flagged: true,
                box: { page: 1, x: 0.16, y: 0.34, w: 0.2, h: 0.04 },
              },
              duration: {
                value: '30 days',
                confidence: 0.75,
                flagged: true,
                box: { page: 1, x: 0.18, y: 0.39, w: 0.2, h: 0.04 },
              },
              timing: {
                value: 'After food',
                confidence: 0.74,
                flagged: true,
                box: { page: 1, x: 0.39, y: 0.39, w: 0.18, h: 0.04 },
              },
            },
          },
          {
            item_id: 'tmp-2',
            kind: 'prescription_item',
            fields: {
              drug_name: {
                value: 'Telmisartan',
                confidence: 0.77,
                flagged: true,
                box: { page: 1, x: 0.14, y: 0.46, w: 0.28, h: 0.04 },
              },
              strength: {
                value: '40 mg',
                confidence: 0.74,
                flagged: true,
                box: { page: 1, x: 0.43, y: 0.46, w: 0.14, h: 0.04 },
              },
              frequency: {
                value: '1-0-0',
                text: 'Once daily',
                confidence: 0.75,
                flagged: true,
              },
              duration: {
                value: '30 days',
                confidence: 0.76,
                flagged: true,
              },
              timing: {
                value: 'Morning',
                confidence: 0.73,
                flagged: true,
              },
            },
          },
          {
            item_id: 'tmp-3',
            kind: 'prescription_item',
            fields: {
              drug_name: {
                value: 'Glimepiride',
                confidence: 0.75,
                flagged: true,
              },
              strength: {
                value: '2 mg',
                confidence: 0.76,
                flagged: true,
              },
              frequency: {
                value: '1-0-0',
                text: 'Once daily',
                confidence: 0.68,
                flagged: true,
              },
              duration: {
                value: '15 days',
                confidence: 0.74,
                flagged: true,
              },
              timing: {
                value: 'Before breakfast',
                confidence: 0.73,
                flagged: true,
              },
            },
          },
        ],
        lab_items: [],
        warnings: ['Handwriting reading is less accurate. Please check every field.'],
      },
    },
    records: [
      {
        id: 'rec-lab-5',
        document_id: 'doc-lab-5',
        record_type: 'lab_report',
        record_date: '2026-11-18',
        doctor_name: null,
        clinic_name: 'Metropolis Diagnostics',
        fields: {
          report_name: 'Diabetes & Metabolic Panel',
          lab_name: 'Metropolis Diagnostics',
          sample_date: '2026-11-18',
        },
        lab_values: [
          { test_name: 'HbA1c', test_key: 'hba1c', value_text: '6.8', unit: '%', ref_text: '4.0 - 5.6', flag: 'high' },
          { test_name: 'Haemoglobin', test_key: 'haemoglobin', value_text: '14.0', unit: 'g/dL', ref_text: '13.0 - 17.0', flag: 'normal' },
          { test_name: 'Fasting Glucose', test_key: 'fasting_glucose', value_text: '121', unit: 'mg/dL', ref_text: '70 - 100', flag: 'high' },
          { test_name: 'LDL Cholesterol', test_key: 'ldl', value_text: '98', unit: 'mg/dL', ref_text: '< 100', flag: 'normal' },
          { test_name: 'Creatinine', test_key: 'creatinine', value_text: '1.0', unit: 'mg/dL', ref_text: '0.7 - 1.3', flag: 'normal' },
        ],
        confirmed: true,
        confirmed_at: '2026-11-18T12:00:00Z',
        edited_by_user: false,
        original_retained: true,
      },
      {
        id: 'rec-hw-1',
        document_id: 'doc-hw-1',
        record_type: 'prescription_item',
        record_date: '2026-10-22',
        doctor_name: 'Dr. M. Krishnan',
        clinic_name: 'Apollo Hospitals',
        fields: {
          drug_name: 'Pantoprazole',
          strength: '40 mg',
          form: 'tablet',
          frequency_code: '1-0-0',
          frequency_text: 'Once daily',
          duration_text: '14 days',
          timing: 'Before breakfast',
        },
        confirmed: true,
        confirmed_at: '2026-10-22T15:20:00Z',
        edited_by_user: true,
        original_retained: true,
        is_handwritten: true,
        ocr_method: 'cloud_vision',
      },
      {
        id: 'rec-rx-1',
        document_id: 'doc-rx-1',
        record_type: 'prescription_item',
        record_date: '2026-10-14',
        doctor_name: 'Dr. Anjali Menon',
        clinic_name: 'Apollo Hospitals',
        fields: {
          drug_name: 'Metformin',
          strength: '500 mg',
          form: 'tablet',
          frequency_code: '1-0-1',
          frequency_text: 'Twice daily',
          duration_text: '30 days',
          timing: 'After food',
        },
        confirmed: true,
        confirmed_at: '2026-10-14T10:15:00Z',
        edited_by_user: false,
        original_retained: true,
        is_handwritten: true,
      },
      {
        id: 'rec-rx-1b',
        document_id: 'doc-rx-1',
        record_type: 'prescription_item',
        record_date: '2026-10-14',
        doctor_name: 'Dr. Anjali Menon',
        clinic_name: 'Apollo Hospitals',
        fields: {
          drug_name: 'Telmisartan',
          strength: '40 mg',
          form: 'tablet',
          frequency_code: '1-0-0',
          frequency_text: 'Once daily',
          duration_text: '30 days',
          timing: 'After breakfast',
        },
        confirmed: true,
        confirmed_at: '2026-10-14T10:15:00Z',
        edited_by_user: false,
        original_retained: true,
        is_handwritten: true,
      },
      {
        id: 'rec-lab-4',
        document_id: 'doc-lab-4',
        record_type: 'lab_report',
        record_date: '2026-08-20',
        doctor_name: null,
        clinic_name: 'Metropolis Diagnostics',
        fields: {
          report_name: 'Comprehensive Blood Panel',
          lab_name: 'Metropolis Diagnostics',
          sample_date: '2026-08-20',
        },
        lab_values: [
          { test_name: 'HbA1c', test_key: 'hba1c', value_text: '7.1', unit: '%', ref_text: '4.0 - 5.6', flag: 'high' },
          { test_name: 'Haemoglobin', test_key: 'haemoglobin', value_text: '13.8', unit: 'g/dL', ref_text: '13.0 - 17.0', flag: 'normal' },
          { test_name: 'Fasting Glucose', test_key: 'fasting_glucose', value_text: '128', unit: 'mg/dL', ref_text: '70 - 100', flag: 'high' },
          { test_name: 'LDL Cholesterol', test_key: 'ldl', value_text: '109', unit: 'mg/dL', ref_text: '< 100', flag: 'high' },
          { test_name: 'Creatinine', test_key: 'creatinine', value_text: '0.9', unit: 'mg/dL', ref_text: '0.7 - 1.3', flag: 'normal' },
        ],
        confirmed: true,
        confirmed_at: '2026-08-20T09:10:00Z',
        edited_by_user: false,
        original_retained: true,
      },
      {
        id: 'rec-rx-2',
        document_id: 'doc-rx-2',
        record_type: 'prescription_item',
        record_date: '2026-07-05',
        doctor_name: 'Dr. Vikram Sethi',
        clinic_name: 'Care Clinic',
        fields: {
          drug_name: 'Atorvastatin',
          strength: '10 mg',
          form: 'tablet',
          frequency_code: '0-0-1',
          frequency_text: 'At bedtime',
          duration_text: '60 days',
          timing: 'Bedtime',
        },
        confirmed: true,
        confirmed_at: '2026-07-05T14:40:00Z',
        edited_by_user: true,
        original_retained: true,
        is_handwritten: true,
      },
      {
        id: 'rec-lab-3',
        document_id: 'doc-lab-3',
        record_type: 'lab_report',
        record_date: '2026-05-12',
        doctor_name: null,
        clinic_name: 'Dr. Lal PathLabs',
        fields: {
          report_name: 'Quarterly Metabolic Panel',
          lab_name: 'Dr. Lal PathLabs',
          sample_date: '2026-05-12',
        },
        lab_values: [
          { test_name: 'HbA1c', test_key: 'hba1c', value_text: '7.4', unit: '%', ref_text: '4.0 - 5.6', flag: 'high' },
          { test_name: 'Haemoglobin', test_key: 'haemoglobin', value_text: '13.1', unit: 'g/dL', ref_text: '13.0 - 17.0', flag: 'normal' },
          { test_name: 'Fasting Glucose', test_key: 'fasting_glucose', value_text: '139', unit: 'mg/dL', ref_text: '70 - 100', flag: 'high' },
          { test_name: 'LDL Cholesterol', test_key: 'ldl', value_text: '118', unit: 'mg/dL', ref_text: '< 100', flag: 'high' },
          { test_name: 'Creatinine', test_key: 'creatinine', value_text: '1.0', unit: 'mg/dL', ref_text: '0.7 - 1.3', flag: 'normal' },
        ],
        confirmed: true,
        confirmed_at: '2026-05-12T09:40:00Z',
        edited_by_user: false,
        original_retained: true,
      },
      {
        id: 'rec-lab-2',
        document_id: 'doc-lab-2',
        record_type: 'lab_report',
        record_date: '2026-02-22',
        doctor_name: null,
        clinic_name: 'Apollo Diagnostics',
        fields: {
          report_name: 'Blood Chemistry Panel',
          lab_name: 'Apollo Diagnostics',
          sample_date: '2026-02-22',
        },
        lab_values: [
          { test_name: 'HbA1c', test_key: 'hba1c', value_text: '7.8', unit: '%', ref_text: '4.0 - 5.6', flag: 'high' },
          { test_name: 'Haemoglobin', test_key: 'haemoglobin', value_text: '12.9', unit: 'g/dL', ref_text: '13.0 - 17.0', flag: 'low' },
          { test_name: 'Fasting Glucose', test_key: 'fasting_glucose', value_text: '148', unit: 'mg/dL', ref_text: '70 - 100', flag: 'high' },
          { test_name: 'LDL Cholesterol', test_key: 'ldl', value_text: '131', unit: 'mg/dL', ref_text: '< 100', flag: 'high' },
          { test_name: 'Creatinine', test_key: 'creatinine', value_text: '0.9', unit: 'mg/dL', ref_text: '0.7 - 1.3', flag: 'normal' },
        ],
        confirmed: true,
        confirmed_at: '2026-02-22T09:30:00Z',
        edited_by_user: false,
        original_retained: true,
      },
      {
        id: 'rec-lab-1',
        document_id: 'doc-lab-1',
        record_type: 'lab_report',
        record_date: '2025-12-10',
        doctor_name: null,
        clinic_name: 'Metropolis Diagnostics',
        fields: {
          report_name: 'Baseline Health Panel',
          lab_name: 'Metropolis Diagnostics',
          sample_date: '2025-12-10',
        },
        lab_values: [
          { test_name: 'HbA1c', test_key: 'hba1c', value_text: '8.1', unit: '%', ref_text: '4.0 - 5.6', flag: 'high' },
          { test_name: 'Haemoglobin', test_key: 'haemoglobin', value_text: '12.6', unit: 'g/dL', ref_text: '13.0 - 17.0', flag: 'low' },
          { test_name: 'Fasting Glucose', test_key: 'fasting_glucose', value_text: '156', unit: 'mg/dL', ref_text: '70 - 100', flag: 'high' },
          { test_name: 'LDL Cholesterol', test_key: 'ldl', value_text: '142', unit: 'mg/dL', ref_text: '< 100', flag: 'high' },
          { test_name: 'Creatinine', test_key: 'creatinine', value_text: '0.9', unit: 'mg/dL', ref_text: '0.7 - 1.3', flag: 'normal' },
        ],
        confirmed: true,
        confirmed_at: '2025-12-10T09:20:00Z',
        edited_by_user: false,
        original_retained: true,
      },
    ],
    labSeries: {
      hba1c: {
        test_key: 'hba1c',
        display_name: 'HbA1c',
        unit: '%',
        ref_low: 4.0,
        ref_high: 5.6,
        latest: { value: 6.8, date: '2026-11-18', flag: 'high' },
        previous: { value: 7.1, date: '2026-08-20' },
        delta: -0.3,
        points: [
          { date: '2025-12-10', value: 8.1, flag: 'high', document_id: 'doc-lab-1' },
          { date: '2026-02-22', value: 7.8, flag: 'high', document_id: 'doc-lab-2' },
          { date: '2026-05-12', value: 7.4, flag: 'high', document_id: 'doc-lab-3' },
          { date: '2026-08-20', value: 7.1, flag: 'high', document_id: 'doc-lab-4' },
          { date: '2026-11-18', value: 6.8, flag: 'high', document_id: 'doc-lab-5' },
        ],
      },
      haemoglobin: {
        test_key: 'haemoglobin',
        display_name: 'Haemoglobin',
        unit: 'g/dL',
        ref_low: 13.0,
        ref_high: 17.0,
        latest: { value: 14.0, date: '2026-11-18', flag: 'normal' },
        previous: { value: 13.8, date: '2026-08-20' },
        delta: 0.2,
        points: [
          { date: '2025-12-10', value: 12.6, flag: 'low', document_id: 'doc-lab-1' },
          { date: '2026-02-22', value: 12.9, flag: 'low', document_id: 'doc-lab-2' },
          { date: '2026-05-12', value: 13.1, flag: 'normal', document_id: 'doc-lab-3' },
          { date: '2026-08-20', value: 13.8, flag: 'normal', document_id: 'doc-lab-4' },
          { date: '2026-11-18', value: 14.0, flag: 'normal', document_id: 'doc-lab-5' },
        ],
      },
      fasting_glucose: {
        test_key: 'fasting_glucose',
        display_name: 'Fasting Glucose',
        unit: 'mg/dL',
        ref_low: 70,
        ref_high: 100,
        latest: { value: 121, date: '2026-11-18', flag: 'high' },
        previous: { value: 128, date: '2026-08-20' },
        delta: -7,
        points: [
          { date: '2025-12-10', value: 156, flag: 'high', document_id: 'doc-lab-1' },
          { date: '2026-02-22', value: 148, flag: 'high', document_id: 'doc-lab-2' },
          { date: '2026-05-12', value: 139, flag: 'high', document_id: 'doc-lab-3' },
          { date: '2026-08-20', value: 128, flag: 'high', document_id: 'doc-lab-4' },
          { date: '2026-11-18', value: 121, flag: 'high', document_id: 'doc-lab-5' },
        ],
      },
      ldl: {
        test_key: 'ldl',
        display_name: 'LDL Cholesterol',
        unit: 'mg/dL',
        ref_low: 0,
        ref_high: 100,
        latest: { value: 98, date: '2026-11-18', flag: 'normal' },
        previous: { value: 109, date: '2026-08-20' },
        delta: -11,
        points: [
          { date: '2025-12-10', value: 142, flag: 'high', document_id: 'doc-lab-1' },
          { date: '2026-02-22', value: 131, flag: 'high', document_id: 'doc-lab-2' },
          { date: '2026-05-12', value: 118, flag: 'high', document_id: 'doc-lab-3' },
          { date: '2026-08-20', value: 109, flag: 'high', document_id: 'doc-lab-4' },
          { date: '2026-11-18', value: 98, flag: 'normal', document_id: 'doc-lab-5' },
        ],
      },
      creatinine: {
        test_key: 'creatinine',
        display_name: 'Creatinine',
        unit: 'mg/dL',
        ref_low: 0.7,
        ref_high: 1.3,
        latest: { value: 1.0, date: '2026-11-18', flag: 'normal' },
        previous: { value: 0.9, date: '2026-08-20' },
        delta: 0.1,
        points: [
          { date: '2025-12-10', value: 0.9, flag: 'normal', document_id: 'doc-lab-1' },
          { date: '2026-02-22', value: 0.9, flag: 'normal', document_id: 'doc-lab-2' },
          { date: '2026-05-12', value: 1.0, flag: 'normal', document_id: 'doc-lab-3' },
          { date: '2026-08-20', value: 0.9, flag: 'normal', document_id: 'doc-lab-4' },
          { date: '2026-11-18', value: 1.0, flag: 'normal', document_id: 'doc-lab-5' },
        ],
      },
    },
    labReports: [
      {
        document_id: 'doc-lab-5',
        date: '2026-11-18',
        report_name: 'Diabetes & Metabolic Panel',
        key_tests: [
          { name: 'HbA1c', value: '6.8', unit: '%', flag: 'high' },
          { name: 'Haemoglobin', value: '14.0', unit: 'g/dL', flag: 'normal' },
          { name: 'LDL Cholesterol', value: '98', unit: 'mg/dL', flag: 'normal' },
        ],
        status: '2 out of range',
      },
      {
        document_id: 'doc-lab-4',
        date: '2026-08-20',
        report_name: 'Comprehensive Blood Panel',
        key_tests: [
          { name: 'HbA1c', value: '7.1', unit: '%', flag: 'high' },
          { name: 'Fasting Glucose', value: '128', unit: 'mg/dL', flag: 'high' },
          { name: 'LDL Cholesterol', value: '109', unit: 'mg/dL', flag: 'high' },
        ],
        status: '3 out of range',
      },
      {
        document_id: 'doc-lab-3',
        date: '2026-05-12',
        report_name: 'Quarterly Metabolic Panel',
        key_tests: [
          { name: 'HbA1c', value: '7.4', unit: '%', flag: 'high' },
          { name: 'Fasting Glucose', value: '139', unit: 'mg/dL', flag: 'high' },
          { name: 'Haemoglobin', value: '13.1', unit: 'g/dL', flag: 'normal' },
        ],
        status: '3 out of range',
      },
      {
        document_id: 'doc-lab-2',
        date: '2026-02-22',
        report_name: 'Blood Chemistry Panel',
        key_tests: [
          { name: 'HbA1c', value: '7.8', unit: '%', flag: 'high' },
          { name: 'Haemoglobin', value: '12.9', unit: 'g/dL', flag: 'low' },
          { name: 'Fasting Glucose', value: '148', unit: 'mg/dL', flag: 'high' },
        ],
        status: '4 out of range',
      },
      {
        document_id: 'doc-lab-1',
        date: '2025-12-10',
        report_name: 'Baseline Health Panel',
        key_tests: [
          { name: 'HbA1c', value: '8.1', unit: '%', flag: 'high' },
          { name: 'Haemoglobin', value: '12.6', unit: 'g/dL', flag: 'low' },
          { name: 'Fasting Glucose', value: '156', unit: 'mg/dL', flag: 'high' },
        ],
        status: '4 out of range',
      },
    ],
    reminderPlans: [
      {
        id: 'plan-1',
        record_id: 'rec-rx-1',
        drug_name: 'Metformin',
        dose_text: '500 mg',
        start_date: '2026-10-14',
        end_date: null,
        as_needed: false,
        active: true,
        source: 'prescription',
        times: [
          {
            id: 'rt-1',
            anchor: 'breakfast',
            relation: 'after',
            offset_minutes: 30,
            custom_time: null,
            days_of_week: null,
            enabled: true,
            resolved_time: '08:30',
          },
          {
            id: 'rt-2',
            anchor: 'dinner',
            relation: 'after',
            offset_minutes: 30,
            custom_time: null,
            days_of_week: null,
            enabled: true,
            resolved_time: '20:30',
          },
        ],
      },
      {
        id: 'plan-2',
        record_id: 'rec-rx-1b',
        drug_name: 'Telmisartan',
        dose_text: '40 mg',
        start_date: '2026-10-14',
        end_date: null,
        as_needed: false,
        active: true,
        source: 'prescription',
        times: [
          {
            id: 'rt-3',
            anchor: 'breakfast',
            relation: 'after',
            offset_minutes: 30,
            custom_time: null,
            days_of_week: null,
            enabled: true,
            resolved_time: '08:30',
          },
        ],
      },
      {
        id: 'plan-3',
        record_id: null,
        drug_name: 'Vitamin D3',
        dose_text: '1000 IU',
        start_date: '2026-10-14',
        end_date: null,
        as_needed: true,
        active: true,
        source: 'manual',
        times: [],
      },
    ],
    todayDoses: [
      {
        dose_id: 'dose-1',
        plan_id: 'plan-1',
        drug_name: 'Metformin',
        dose_text: '500 mg',
        label: 'After Breakfast · 8:30 AM',
        scheduled_for: new Date(Date.now() - 10 * 60 * 1000).toISOString(),
        status: 'pending',
        snoozed_until: null,
      },
      {
        dose_id: 'dose-2',
        plan_id: 'plan-2',
        drug_name: 'Telmisartan',
        dose_text: '40 mg',
        label: 'After Breakfast · 8:30 AM',
        scheduled_for: new Date(Date.now() - 4 * 60 * 60 * 1000).toISOString(),
        status: 'taken',
        snoozed_until: null,
      },
      {
        dose_id: 'dose-3',
        plan_id: 'plan-1',
        drug_name: 'Metformin',
        dose_text: '500 mg',
        label: 'After Dinner · 8:30 PM',
        scheduled_for: new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString(),
        status: 'pending',
        snoozed_until: null,
      },
    ],
    adherence: { taken: 12, due: 14, days: 7 },
    emergencyProfile: {
      blood_group: 'O+',
      allergies: ['Penicillin', 'Peanuts'],
      conditions: [
        { label: 'Type 2 Diabetes', guidance_key: 'diabetes' },
        { label: 'Hypertension', guidance_key: null },
      ],
      headline_condition_key: 'diabetes',
      critical_medications: [
        { name: 'Metformin', dose: '500 mg' },
        { name: 'Telmisartan', dose: '40 mg' },
      ],
      notes: 'Check blood sugar first if drowsy or confused.',
      notify_on_scan: true,
      profile_updated_at: '2026-11-20T10:00:00Z',
    },
    contacts: [
      {
        id: 'contact-1',
        name: 'Meera Verma',
        relation: 'Mother',
        email: 'meera.demo@example.com',
        phone: '+91 90000 00002',
        telegram_chat_id: null,
        position: 1,
      },
      {
        id: 'contact-2',
        name: 'Arjun Verma',
        relation: 'Brother',
        email: 'arjun.demo@example.com',
        phone: '+91 90000 00003',
        telegram_chat_id: null,
        position: 2,
      },
    ],
    qr: {
      active: true,
      token: 'rohan-demo-qr-token',
      created_at: '2026-10-15T09:00:00Z',
      last_scanned_at: '2026-11-25T16:40:00Z',
      scan_count: 2,
      url: `${typeof window !== 'undefined' ? window.location.origin : 'http://localhost:5173'}/e/rohan-demo-qr-token`,
      qr_png_base64: null,
    },
    suggestions: [
      {
        id: 'sug-1',
        kind: 'add_medication',
        payload: { name: 'Atorvastatin', dose: '10 mg' },
        reason: 'Add Atorvastatin 10 mg to your emergency medications?',
        created_at: '2026-11-25T12:00:00Z',
      },
      {
        id: 'sug-2',
        kind: 'add_condition',
        payload: { label: 'Severe allergy (anaphylaxis)', guidance_key: 'severe_allergy' },
        reason: 'You listed Penicillin & Peanuts allergies. Add severe allergy guidance to Emergency QR?',
        created_at: '2026-11-26T09:00:00Z',
      },
    ],
    shares: [
      {
        id: 'share-1',
        token: 'rohan-dr-rao-share',
        label: 'Dr. Rao — Endocrine Follow-up',
        record_count: 3,
        record_ids: ['rec-lab-5', 'rec-rx-1', 'rec-rx-1b'],
        created_at: '2026-11-26T10:00:00Z',
        expires_at: '2026-12-20T10:00:00Z',
        view_count: 2,
        status: 'active',
      },
      {
        id: 'share-2',
        token: 'rohan-old-share',
        label: 'Dr. Menon — Oct Visit',
        record_count: 2,
        record_ids: ['rec-lab-4', 'rec-rx-2'],
        created_at: '2026-10-14T08:00:00Z',
        expires_at: '2026-10-21T08:00:00Z',
        view_count: 1,
        status: 'expired',
      },
      {
        id: 'share-3',
        token: 'rohan-revoked-share',
        label: 'Lab Consultation Link',
        record_count: 1,
        record_ids: ['rec-lab-5'],
        created_at: '2026-11-01T11:00:00Z',
        expires_at: '2026-12-25T11:00:00Z',
        view_count: 0,
        status: 'revoked',
      },
    ],
    audit: [
      {
        id: 'aud-1',
        created_at: '2026-11-28T09:15:00Z',
        event_type: 'document_uploaded',
        actor_type: 'owner',
        actor_label: 'Rohan Verma',
        details: { doc_type: 'prescription', size_bytes: 421800 },
        ip_prefix: '103.21.x.x',
        result: 'success',
      },
      {
        id: 'aud-2',
        created_at: '2026-11-26T14:12:00Z',
        event_type: 'share_viewed',
        actor_type: 'doctor_link',
        actor_label: 'Dr. Rao — Endocrine Follow-up',
        details: { share_id: 'share-1' },
        ip_prefix: '49.36.x.x',
        result: 'success',
      },
      {
        id: 'aud-3',
        created_at: '2026-11-26T10:00:00Z',
        event_type: 'share_created',
        actor_type: 'owner',
        actor_label: 'Rohan Verma',
        details: { record_count: 3, expires_in_hours: 168 },
        ip_prefix: '103.21.x.x',
        result: 'success',
      },
      {
        id: 'aud-4',
        created_at: '2026-11-25T16:40:20Z',
        event_type: 'emergency_scan_alert',
        actor_type: 'public_qr',
        actor_label: 'Emergency QR',
        details: { status: 'sent', contacts: 2 },
        ip_prefix: '106.51.x.x',
        result: 'success',
      },
      {
        id: 'aud-5',
        created_at: '2026-11-25T16:40:15Z',
        event_type: 'emergency_viewed',
        actor_type: 'public_qr',
        actor_label: 'Emergency QR',
        details: {},
        ip_prefix: '106.51.x.x',
        result: 'success',
      },
      {
        id: 'aud-6',
        created_at: '2026-10-22T15:10:00Z',
        event_type: 'handwriting_sent',
        actor_type: 'owner',
        actor_label: 'Rohan Verma',
        details: { pages: 1 },
        ip_prefix: '103.21.x.x',
        result: 'success',
      },
      {
        id: 'aud-7',
        created_at: '2026-11-10T09:05:00Z',
        event_type: 'share_denied',
        actor_type: 'doctor_link',
        actor_label: 'Lab Consultation Link',
        details: { share_id: 'share-3' },
        ip_prefix: '152.58.x.x',
        result: 'denied',
      },
    ],
  },

  'demo.neha@example.com': {
    password: 'Demo@Prana2026!',
    user: {
      id: 'user-neha',
      full_name: 'Neha Kulkarni',
      email: 'demo.neha@example.com',
      date_of_birth: '2000-07-19',
      age: 26,
      phone: '+91 90000 00010',
      onboarding: {
        document: true,
        profile: true,
        contact: true,
        qr: true,
        reminders: true,
      },
    },
    settings: {
      timezone: 'Asia/Kolkata',
      meal_times: { breakfast: '08:00', lunch: '13:00', dinner: '20:00', bedtime: '22:00' },
      push_show_names: false,
      lab_stale_months: 6,
    },
    documents: [
      {
        id: 'neha-doc-lab-review-1',
        filename: 'sahyadri_neuro_metabolic_nov2026.pdf',
        doc_type: 'lab_report',
        status: 'needs_review',
        uploaded_at: '2026-11-29T09:45:00Z',
        flagged_count: 2,
        original_retained: true,
        ocr_method: 'tesseract',
        is_handwritten: false,
        summary_title: 'Thyroid, Iron & Liver Panel — 29 Nov 2026',
      },
      {
        id: 'neha-doc-1',
        filename: 'deccan_neuro_rx_nov2026.jpg',
        doc_type: 'prescription',
        status: 'confirmed',
        uploaded_at: '2026-11-12T10:00:00Z',
        flagged_count: 0,
        original_retained: true,
        ocr_method: 'cloud_vision',
        is_handwritten: true,
        summary_title: 'Deccan Neuro Clinic Prescription — 12 Nov 2026',
      },
      {
        id: 'neha-doc-lab-2',
        filename: 'sahyadri_cbc_nov2026.pdf',
        doc_type: 'lab_report',
        status: 'confirmed',
        uploaded_at: '2026-11-10T09:00:00Z',
        flagged_count: 0,
        original_retained: true,
        ocr_method: 'tesseract',
        is_handwritten: false,
        summary_title: 'Complete Blood Count & Vitamin Panel — 10 Nov 2026',
      },
      {
        id: 'neha-doc-lab-1',
        filename: 'sahyadri_cbc_aug2026.pdf',
        doc_type: 'lab_report',
        status: 'confirmed',
        uploaded_at: '2026-08-14T09:00:00Z',
        flagged_count: 0,
        original_retained: true,
        ocr_method: 'tesseract',
        is_handwritten: false,
        summary_title: 'Baseline Blood Panel — 14 Aug 2026',
      },
      {
        id: 'neha-doc-lab-0',
        filename: 'deccan_diagnostics_may2026.pdf',
        doc_type: 'lab_report',
        status: 'confirmed',
        uploaded_at: '2026-05-10T08:45:00Z',
        flagged_count: 0,
        original_retained: true,
        ocr_method: 'tesseract',
        is_handwritten: false,
        summary_title: 'Haematology & B12 Screen — 10 May 2026',
      },
    ],
    documentPreviews: {
      'neha-doc-lab-review-1': makePrintedLabSvg('Sahyadri Diagnostics', 'Thyroid, Iron & Liver Panel', '29 Nov 2026', [
        { test: 'Haemoglobin', val: '12.6', unit: 'g/dL', ref: '12.0 - 15.5', flag: 'normal' },
        { test: 'Vitamin B12', val: '435', unit: 'pg/mL', ref: '200 - 900', flag: 'normal' },
        { test: 'Serum Ferritin', val: '24', unit: 'ng/mL', ref: '15 - 150', flag: 'normal' },
        { test: 'TSH', val: '2.5', unit: 'mIU/L', ref: '0.4 - 4.2', flag: 'normal' },
      ]),
      'neha-doc-1': makeHandwrittenPrescriptionSvg(
        'Deccan Neuro Clinic',
        'Dr. R. Deshmukh',
        '12 Nov 2026',
        [
          { name: 'Levetiracetam', dose: '500 mg', freq: '1 - 0 - 1', dur: 'for 60 days', note: 'after food' },
          { name: 'Vitamin B12', dose: '1500 mcg', freq: '1 - 0 - 0', dur: 'for 30 days', note: 'after breakfast' },
        ]
      ),
      'neha-doc-lab-2': makePrintedLabSvg('Sahyadri Diagnostics', 'CBC & Vitamin Panel', '10 Nov 2026', [
        { test: 'Haemoglobin', val: '12.4', unit: 'g/dL', ref: '12.0 - 15.5', flag: 'normal' },
        { test: 'Vitamin B12', val: '410', unit: 'pg/mL', ref: '200 - 900', flag: 'normal' },
        { test: 'TSH', val: '2.8', unit: 'mIU/L', ref: '0.4 - 4.2', flag: 'normal' },
      ]),
      'neha-doc-lab-1': makePrintedLabSvg('Sahyadri Diagnostics', 'Baseline Blood Panel', '14 Aug 2026', [
        { test: 'Haemoglobin', val: '11.4', unit: 'g/dL', ref: '12.0 - 15.5', flag: 'low' },
        { test: 'Vitamin B12', val: '215', unit: 'pg/mL', ref: '200 - 900', flag: 'normal' },
        { test: 'TSH', val: '3.1', unit: 'mIU/L', ref: '0.4 - 4.2', flag: 'normal' },
      ]),
      'neha-doc-lab-0': makePrintedLabSvg('Deccan Diagnostics', 'Haematology & B12 Screen', '10 May 2026', [
        { test: 'Haemoglobin', val: '11.1', unit: 'g/dL', ref: '12.0 - 15.5', flag: 'low' },
        { test: 'Vitamin B12', val: '190', unit: 'pg/mL', ref: '200 - 900', flag: 'low' },
        { test: 'TSH', val: '3.4', unit: 'mIU/L', ref: '0.4 - 4.2', flag: 'normal' },
      ]),
    },
    documentDetails: {
      'neha-doc-lab-review-1': {
        id: 'neha-doc-lab-review-1',
        status: 'needs_review',
        doc_type: 'lab_report',
        page_count: 1,
        ocr_method: 'tesseract',
        is_handwritten: false,
        original_retained: true,
        header: {
          record_date: { value: '2026-11-29', confidence: 0.96, flagged: false },
          report_name: { value: 'Thyroid, Iron & Liver Panel', confidence: 0.94, flagged: false },
          lab_name: { value: 'Sahyadri Diagnostics', confidence: 0.95, flagged: false },
        },
        items: [],
        lab_items: [
          {
            item_id: 'neha-rev-lab-1',
            test_name: { value: 'Haemoglobin', confidence: 0.96, flagged: false },
            value: {
              value: '12.6',
              confidence: 0.74,
              flagged: true,
              box: { page: 1, x: 0.41, y: 0.255, w: 0.12, h: 0.032 },
            },
            unit: { value: 'g/dL', confidence: 0.95, flagged: false },
            ref_range: { value: '12.0 - 15.5', confidence: 0.94, flagged: false },
            flag: 'normal',
          },
          {
            item_id: 'neha-rev-lab-2',
            test_name: { value: 'Vitamin B12', confidence: 0.95, flagged: false },
            value: { value: '435', confidence: 0.93, flagged: false },
            unit: { value: 'pg/mL', confidence: 0.94, flagged: false },
            ref_range: { value: '200 - 900', confidence: 0.92, flagged: false },
            flag: 'normal',
          },
          {
            item_id: 'neha-rev-lab-3',
            test_name: { value: 'Serum Ferritin', confidence: 0.93, flagged: false },
            value: {
              value: '24',
              confidence: 0.70,
              flagged: true,
              box: { page: 1, x: 0.41, y: 0.394, w: 0.12, h: 0.032 },
            },
            unit: { value: 'ng/mL', confidence: 0.91, flagged: false },
            ref_range: { value: '15 - 150', confidence: 0.92, flagged: false },
            flag: 'normal',
          },
          {
            item_id: 'neha-rev-lab-4',
            test_name: { value: 'TSH', confidence: 0.96, flagged: false },
            value: { value: '2.5', confidence: 0.95, flagged: false },
            unit: { value: 'mIU/L', confidence: 0.95, flagged: false },
            ref_range: { value: '0.4 - 4.2', confidence: 0.94, flagged: false },
            flag: 'normal',
          },
        ],
        warnings: ['2 lab values have lower OCR confidence. Please check the amber fields before confirming.'],
      },
    },
    records: [
      {
        id: 'neha-rec-1',
        document_id: 'neha-doc-1',
        record_type: 'prescription_item',
        record_date: '2026-11-12',
        doctor_name: 'Dr. R. Deshmukh',
        clinic_name: 'Deccan Neuro Clinic',
        fields: {
          drug_name: 'Levetiracetam',
          strength: '500 mg',
          form: 'tablet',
          frequency_code: '1-0-1',
          frequency_text: 'Twice daily',
          duration_text: '60 days',
          timing: 'After food',
        },
        confirmed: true,
        confirmed_at: '2026-11-12T10:15:00Z',
        edited_by_user: false,
        original_retained: true,
        is_handwritten: true,
      },
      {
        id: 'neha-rec-lab-2',
        document_id: 'neha-doc-lab-2',
        record_type: 'lab_report',
        record_date: '2026-11-10',
        doctor_name: null,
        clinic_name: 'Sahyadri Diagnostics',
        fields: {
          report_name: 'CBC & Vitamin Panel',
          lab_name: 'Sahyadri Diagnostics',
          sample_date: '2026-11-10',
        },
        lab_values: [
          { test_name: 'Haemoglobin', test_key: 'haemoglobin', value_text: '12.4', unit: 'g/dL', ref_text: '12.0 - 15.5', flag: 'normal' },
          { test_name: 'Vitamin B12', test_key: 'vitamin_b12', value_text: '410', unit: 'pg/mL', ref_text: '200 - 900', flag: 'normal' },
          { test_name: 'TSH', test_key: 'tsh', value_text: '2.8', unit: 'mIU/L', ref_text: '0.4 - 4.2', flag: 'normal' },
        ],
        confirmed: true,
        confirmed_at: '2026-11-10T09:30:00Z',
        edited_by_user: false,
        original_retained: true,
      },
      {
        id: 'neha-rec-lab-1',
        document_id: 'neha-doc-lab-1',
        record_type: 'lab_report',
        record_date: '2026-08-14',
        doctor_name: null,
        clinic_name: 'Sahyadri Diagnostics',
        fields: {
          report_name: 'Baseline Blood Panel',
          lab_name: 'Sahyadri Diagnostics',
          sample_date: '2026-08-14',
        },
        lab_values: [
          { test_name: 'Haemoglobin', test_key: 'haemoglobin', value_text: '11.4', unit: 'g/dL', ref_text: '12.0 - 15.5', flag: 'low' },
          { test_name: 'Vitamin B12', test_key: 'vitamin_b12', value_text: '215', unit: 'pg/mL', ref_text: '200 - 900', flag: 'normal' },
          { test_name: 'TSH', test_key: 'tsh', value_text: '3.1', unit: 'mIU/L', ref_text: '0.4 - 4.2', flag: 'normal' },
        ],
        confirmed: true,
        confirmed_at: '2026-08-14T09:30:00Z',
        edited_by_user: false,
        original_retained: true,
      },
      {
        id: 'neha-rec-lab-0',
        document_id: 'neha-doc-lab-0',
        record_type: 'lab_report',
        record_date: '2026-05-10',
        doctor_name: null,
        clinic_name: 'Deccan Diagnostics',
        fields: {
          report_name: 'Haematology & B12 Screen',
          lab_name: 'Deccan Diagnostics',
          sample_date: '2026-05-10',
        },
        lab_values: [
          { test_name: 'Haemoglobin', test_key: 'haemoglobin', value_text: '11.1', unit: 'g/dL', ref_text: '12.0 - 15.5', flag: 'low' },
          { test_name: 'Vitamin B12', test_key: 'vitamin_b12', value_text: '190', unit: 'pg/mL', ref_text: '200 - 900', flag: 'low' },
          { test_name: 'TSH', test_key: 'tsh', value_text: '3.4', unit: 'mIU/L', ref_text: '0.4 - 4.2', flag: 'normal' },
        ],
        confirmed: true,
        confirmed_at: '2026-05-10T09:15:00Z',
        edited_by_user: false,
        original_retained: true,
      },
    ],
    labSeries: {
      haemoglobin: {
        test_key: 'haemoglobin',
        display_name: 'Haemoglobin',
        unit: 'g/dL',
        ref_low: 12.0,
        ref_high: 15.5,
        latest: { value: 12.4, date: '2026-11-10', flag: 'normal' },
        previous: { value: 11.4, date: '2026-08-14' },
        delta: 1.0,
        points: [
          { date: '2026-05-10', value: 11.1, flag: 'low', document_id: 'neha-doc-lab-0' },
          { date: '2026-08-14', value: 11.4, flag: 'low', document_id: 'neha-doc-lab-1' },
          { date: '2026-11-10', value: 12.4, flag: 'normal', document_id: 'neha-doc-lab-2' },
        ],
      },
      vitamin_b12: {
        test_key: 'vitamin_b12',
        display_name: 'Vitamin B12',
        unit: 'pg/mL',
        ref_low: 200,
        ref_high: 900,
        latest: { value: 410, date: '2026-11-10', flag: 'normal' },
        previous: { value: 215, date: '2026-08-14' },
        delta: 195,
        points: [
          { date: '2026-05-10', value: 190, flag: 'low', document_id: 'neha-doc-lab-0' },
          { date: '2026-08-14', value: 215, flag: 'normal', document_id: 'neha-doc-lab-1' },
          { date: '2026-11-10', value: 410, flag: 'normal', document_id: 'neha-doc-lab-2' },
        ],
      },
      tsh: {
        test_key: 'tsh',
        display_name: 'TSH',
        unit: 'mIU/L',
        ref_low: 0.4,
        ref_high: 4.2,
        latest: { value: 2.8, date: '2026-11-10', flag: 'normal' },
        previous: { value: 3.1, date: '2026-08-14' },
        delta: -0.3,
        points: [
          { date: '2026-05-10', value: 3.4, flag: 'normal', document_id: 'neha-doc-lab-0' },
          { date: '2026-08-14', value: 3.1, flag: 'normal', document_id: 'neha-doc-lab-1' },
          { date: '2026-11-10', value: 2.8, flag: 'normal', document_id: 'neha-doc-lab-2' },
        ],
      },
    },
    labReports: [
      {
        document_id: 'neha-doc-lab-2',
        date: '2026-11-10',
        report_name: 'CBC & Vitamin Panel',
        key_tests: [
          { name: 'Haemoglobin', value: '12.4', unit: 'g/dL', flag: 'normal' },
          { name: 'Vitamin B12', value: '410', unit: 'pg/mL', flag: 'normal' },
          { name: 'TSH', value: '2.8', unit: 'mIU/L', flag: 'normal' },
        ],
        status: 'All within range',
      },
      {
        document_id: 'neha-doc-lab-1',
        date: '2026-08-14',
        report_name: 'Baseline Blood Panel',
        key_tests: [
          { name: 'Haemoglobin', value: '11.4', unit: 'g/dL', flag: 'low' },
          { name: 'Vitamin B12', value: '215', unit: 'pg/mL', flag: 'normal' },
          { name: 'TSH', value: '3.1', unit: 'mIU/L', flag: 'normal' },
        ],
        status: '1 out of range',
      },
      {
        document_id: 'neha-doc-lab-0',
        date: '2026-05-10',
        report_name: 'Haematology & B12 Screen',
        key_tests: [
          { name: 'Haemoglobin', value: '11.1', unit: 'g/dL', flag: 'low' },
          { name: 'Vitamin B12', value: '190', unit: 'pg/mL', flag: 'low' },
          { name: 'TSH', value: '3.4', unit: 'mIU/L', flag: 'normal' },
        ],
        status: '2 out of range',
      },
    ],
    reminderPlans: [
      {
        id: 'neha-plan-1',
        record_id: 'neha-rec-1',
        drug_name: 'Levetiracetam',
        dose_text: '500 mg',
        start_date: '2026-11-12',
        end_date: null,
        as_needed: false,
        active: true,
        source: 'prescription',
        times: [
          {
            id: 'n-rt-1',
            anchor: 'breakfast',
            relation: 'after',
            offset_minutes: 30,
            custom_time: null,
            days_of_week: null,
            enabled: true,
            resolved_time: '08:30',
          },
          {
            id: 'n-rt-2',
            anchor: 'dinner',
            relation: 'after',
            offset_minutes: 30,
            custom_time: null,
            days_of_week: null,
            enabled: true,
            resolved_time: '20:30',
          },
        ],
      },
    ],
    todayDoses: [
      {
        dose_id: 'neha-dose-1',
        plan_id: 'neha-plan-1',
        drug_name: 'Levetiracetam',
        dose_text: '500 mg',
        label: 'After Breakfast · 8:30 AM',
        scheduled_for: new Date(Date.now() - 15 * 60 * 1000).toISOString(),
        status: 'pending',
        snoozed_until: null,
      },
    ],
    adherence: { taken: 13, due: 14, days: 7 },
    emergencyProfile: {
      blood_group: 'A+',
      allergies: [],
      conditions: [{ label: 'Epilepsy', guidance_key: 'epilepsy' }],
      headline_condition_key: 'epilepsy',
      critical_medications: [{ name: 'Levetiracetam', dose: '500 mg' }],
      notes: '',
      notify_on_scan: true,
      profile_updated_at: '2026-11-12T10:00:00Z',
    },
    contacts: [
      {
        id: 'nc-1',
        name: 'Suresh',
        relation: 'Father',
        email: 'suresh.demo@example.com',
        phone: '+91 90000 00011',
        telegram_chat_id: null,
        position: 1,
      },
      {
        id: 'nc-2',
        name: 'Lakshmi',
        relation: 'Mother',
        email: 'lakshmi.demo@example.com',
        phone: '+91 90000 00012',
        telegram_chat_id: null,
        position: 2,
      },
    ],
    qr: {
      active: true,
      token: 'neha-demo-qr-token',
      created_at: '2026-11-12T10:05:00Z',
      last_scanned_at: null,
      scan_count: 0,
      url: `${typeof window !== 'undefined' ? window.location.origin : 'http://localhost:5173'}/e/neha-demo-qr-token`,
      qr_png_base64: null,
    },
    suggestions: [],
    shares: [],
    audit: [
      {
        id: 'neha-aud-1',
        created_at: '2026-11-12T10:05:00Z',
        event_type: 'qr_generated',
        actor_type: 'owner',
        actor_label: 'Neha Kulkarni',
        details: {},
        ip_prefix: '103.21.x.x',
        result: 'success',
      },
    ],
  },

  'demo.ananya@example.com': {
    password: 'Demo@Prana2026!',
    user: {
      id: 'user-ananya',
      full_name: 'Ananya Rao',
      email: 'demo.ananya@example.com',
      date_of_birth: '1998-01-22',
      age: 28,
      phone: '+91 90000 00020',
      onboarding: {
        document: true,
        profile: true,
        contact: true,
        qr: true,
        reminders: true,
      },
    },
    settings: {
      timezone: 'Asia/Kolkata',
      meal_times: { breakfast: '08:00', lunch: '13:00', dinner: '20:00', bedtime: '22:00' },
      push_show_names: false,
      lab_stale_months: 6,
    },
    documents: [
      {
        id: 'ananya-doc-lab-review-1',
        filename: 'thyrocare_iron_cbc_nov2026.pdf',
        doc_type: 'lab_report',
        status: 'needs_review',
        uploaded_at: '2026-11-30T08:50:00Z',
        flagged_count: 2,
        original_retained: true,
        ocr_method: 'tesseract',
        is_handwritten: false,
        summary_title: 'CBC & Iron Studies Panel — 30 Nov 2026',
      },
      {
        id: 'ananya-doc-rx-1',
        filename: 'manipal_pulmo_rx_nov2026.jpg',
        doc_type: 'prescription',
        status: 'confirmed',
        uploaded_at: '2026-11-15T10:30:00Z',
        flagged_count: 0,
        original_retained: true,
        ocr_method: 'cloud_vision',
        is_handwritten: true,
        summary_title: 'Manipal Pulmonary Prescription — 15 Nov 2026',
      },
      {
        id: 'ananya-doc-lab-2',
        filename: 'thyrocare_profile_nov2026.pdf',
        doc_type: 'lab_report',
        status: 'confirmed',
        uploaded_at: '2026-11-14T08:30:00Z',
        flagged_count: 0,
        original_retained: true,
        ocr_method: 'tesseract',
        is_handwritten: false,
        summary_title: 'Thyroid & Vitamin D Panel — 14 Nov 2026',
      },
      {
        id: 'ananya-doc-lab-1',
        filename: 'thyrocare_profile_aug2026.pdf',
        doc_type: 'lab_report',
        status: 'confirmed',
        uploaded_at: '2026-08-10T08:30:00Z',
        flagged_count: 0,
        original_retained: true,
        ocr_method: 'tesseract',
        is_handwritten: false,
        summary_title: 'Thyroid & Vitamin D Panel — 10 Aug 2026',
      },
      {
        id: 'ananya-doc-lab-0',
        filename: 'thyrocare_profile_may2026.pdf',
        doc_type: 'lab_report',
        status: 'confirmed',
        uploaded_at: '2026-05-05T08:30:00Z',
        flagged_count: 0,
        original_retained: true,
        ocr_method: 'tesseract',
        is_handwritten: false,
        summary_title: 'Baseline Thyroid & Vitamin Screen — 05 May 2026',
      },
    ],
    documentPreviews: {
      'ananya-doc-lab-review-1': makePrintedLabSvg('Thyrocare Labs', 'CBC & Iron Studies Panel', '30 Nov 2026', [
        { test: 'Haemoglobin', val: '12.8', unit: 'g/dL', ref: '12.0 - 15.5', flag: 'normal' },
        { test: 'Serum Ferritin', val: '18', unit: 'ng/mL', ref: '15 - 150', flag: 'normal' },
        { test: 'TSH', val: '3.0', unit: 'mIU/L', ref: '0.4 - 4.2', flag: 'normal' },
        { test: 'Vitamin D', val: '32', unit: 'ng/mL', ref: '30 - 100', flag: 'normal' },
      ]),
      'ananya-doc-rx-1': makeHandwrittenPrescriptionSvg(
        'Manipal Hospitals',
        'Dr. Priya Nair',
        '15 Nov 2026',
        [
          { name: 'Levothyroxine', dose: '50 mcg', freq: '1 - 0 - 0', dur: 'for 90 days', note: 'empty stomach' },
          { name: 'Salbutamol Inhaler', dose: '100 mcg', freq: 'SOS', dur: 'as needed', note: '2 puffs if wheeze' },
        ]
      ),
      'ananya-doc-lab-2': makePrintedLabSvg('Thyrocare Labs', 'Thyroid & Vitamin D Panel', '14 Nov 2026', [
        { test: 'TSH', val: '3.2', unit: 'mIU/L', ref: '0.4 - 4.2', flag: 'normal' },
        { test: 'Vitamin D', val: '28', unit: 'ng/mL', ref: '30 - 100', flag: 'low' },
        { test: 'Haemoglobin', val: '12.6', unit: 'g/dL', ref: '12.0 - 15.5', flag: 'normal' },
      ]),
      'ananya-doc-lab-1': makePrintedLabSvg('Thyrocare Labs', 'Thyroid & Vitamin D Panel', '10 Aug 2026', [
        { test: 'TSH', val: '5.1', unit: 'mIU/L', ref: '0.4 - 4.2', flag: 'high' },
        { test: 'Vitamin D', val: '19', unit: 'ng/mL', ref: '30 - 100', flag: 'low' },
        { test: 'Haemoglobin', val: '12.2', unit: 'g/dL', ref: '12.0 - 15.5', flag: 'normal' },
      ]),
      'ananya-doc-lab-0': makePrintedLabSvg('Thyrocare Labs', 'Baseline Thyroid & Vitamin Screen', '05 May 2026', [
        { test: 'TSH', val: '6.0', unit: 'mIU/L', ref: '0.4 - 4.2', flag: 'high' },
        { test: 'Vitamin D', val: '16', unit: 'ng/mL', ref: '30 - 100', flag: 'low' },
        { test: 'Haemoglobin', val: '11.8', unit: 'g/dL', ref: '12.0 - 15.5', flag: 'low' },
      ]),
    },
    documentDetails: {
      'ananya-doc-lab-review-1': {
        id: 'ananya-doc-lab-review-1',
        status: 'needs_review',
        doc_type: 'lab_report',
        page_count: 1,
        ocr_method: 'tesseract',
        is_handwritten: false,
        original_retained: true,
        header: {
          record_date: { value: '2026-11-30', confidence: 0.96, flagged: false },
          report_name: { value: 'CBC & Iron Studies Panel', confidence: 0.95, flagged: false },
          lab_name: { value: 'Thyrocare Labs', confidence: 0.95, flagged: false },
        },
        items: [],
        lab_items: [
          {
            item_id: 'ananya-rev-lab-1',
            test_name: { value: 'Haemoglobin', confidence: 0.96, flagged: false },
            value: { value: '12.8', confidence: 0.94, flagged: false },
            unit: { value: 'g/dL', confidence: 0.95, flagged: false },
            ref_range: { value: '12.0 - 15.5', confidence: 0.93, flagged: false },
            flag: 'normal',
          },
          {
            item_id: 'ananya-rev-lab-2',
            test_name: { value: 'Serum Ferritin', confidence: 0.94, flagged: false },
            value: {
              value: '18',
              confidence: 0.72,
              flagged: true,
              box: { page: 1, x: 0.41, y: 0.324, w: 0.12, h: 0.032 },
            },
            unit: { value: 'ng/mL', confidence: 0.94, flagged: false },
            ref_range: { value: '15 - 150', confidence: 0.92, flagged: false },
            flag: 'normal',
          },
          {
            item_id: 'ananya-rev-lab-3',
            test_name: { value: 'TSH', confidence: 0.96, flagged: false },
            value: { value: '3.0', confidence: 0.95, flagged: false },
            unit: { value: 'mIU/L', confidence: 0.95, flagged: false },
            ref_range: { value: '0.4 - 4.2', confidence: 0.94, flagged: false },
            flag: 'normal',
          },
          {
            item_id: 'ananya-rev-lab-4',
            test_name: { value: 'Vitamin D', confidence: 0.95, flagged: false },
            value: {
              value: '32',
              confidence: 0.73,
              flagged: true,
              box: { page: 1, x: 0.41, y: 0.463, w: 0.12, h: 0.032 },
            },
            unit: { value: 'ng/mL', confidence: 0.94, flagged: false },
            ref_range: { value: '30 - 100', confidence: 0.93, flagged: false },
            flag: 'normal',
          },
        ],
        warnings: ['2 lab values have lower OCR confidence. Please verify the amber values before confirming.'],
      },
    },
    records: [
      {
        id: 'ananya-rec-1',
        document_id: 'ananya-doc-rx-1',
        record_type: 'prescription_item',
        record_date: '2026-11-15',
        doctor_name: 'Dr. Priya Nair',
        clinic_name: 'Manipal Hospitals',
        fields: {
          drug_name: 'Levothyroxine',
          strength: '50 mcg',
          form: 'tablet',
          frequency_code: '1-0-0',
          frequency_text: 'Once daily',
          duration_text: '90 days',
          timing: 'Before breakfast',
        },
        confirmed: true,
        confirmed_at: '2026-11-15T10:45:00Z',
        edited_by_user: false,
        original_retained: true,
        is_handwritten: true,
      },
      {
        id: 'ananya-rec-lab-2',
        document_id: 'ananya-doc-lab-2',
        record_type: 'lab_report',
        record_date: '2026-11-14',
        doctor_name: null,
        clinic_name: 'Thyrocare Labs',
        fields: {
          report_name: 'Thyroid & Vitamin D Panel',
          lab_name: 'Thyrocare Labs',
          sample_date: '2026-11-14',
        },
        lab_values: [
          { test_name: 'TSH', test_key: 'tsh', value_text: '3.2', unit: 'mIU/L', ref_text: '0.4 - 4.2', flag: 'normal' },
          { test_name: 'Vitamin D', test_key: 'vitamin_d', value_text: '28', unit: 'ng/mL', ref_text: '30 - 100', flag: 'low' },
          { test_name: 'Haemoglobin', test_key: 'haemoglobin', value_text: '12.6', unit: 'g/dL', ref_text: '12.0 - 15.5', flag: 'normal' },
        ],
        confirmed: true,
        confirmed_at: '2026-11-14T09:00:00Z',
        edited_by_user: false,
        original_retained: true,
      },
      {
        id: 'ananya-rec-lab-1',
        document_id: 'ananya-doc-lab-1',
        record_type: 'lab_report',
        record_date: '2026-08-10',
        doctor_name: null,
        clinic_name: 'Thyrocare Labs',
        fields: {
          report_name: 'Thyroid & Vitamin D Panel',
          lab_name: 'Thyrocare Labs',
          sample_date: '2026-08-10',
        },
        lab_values: [
          { test_name: 'TSH', test_key: 'tsh', value_text: '5.1', unit: 'mIU/L', ref_text: '0.4 - 4.2', flag: 'high' },
          { test_name: 'Vitamin D', test_key: 'vitamin_d', value_text: '19', unit: 'ng/mL', ref_text: '30 - 100', flag: 'low' },
          { test_name: 'Haemoglobin', test_key: 'haemoglobin', value_text: '12.2', unit: 'g/dL', ref_text: '12.0 - 15.5', flag: 'normal' },
        ],
        confirmed: true,
        confirmed_at: '2026-08-10T09:00:00Z',
        edited_by_user: false,
        original_retained: true,
      },
      {
        id: 'ananya-rec-lab-0',
        document_id: 'ananya-doc-lab-0',
        record_type: 'lab_report',
        record_date: '2026-05-05',
        doctor_name: null,
        clinic_name: 'Thyrocare Labs',
        fields: {
          report_name: 'Baseline Thyroid & Vitamin Screen',
          lab_name: 'Thyrocare Labs',
          sample_date: '2026-05-05',
        },
        lab_values: [
          { test_name: 'TSH', test_key: 'tsh', value_text: '6.0', unit: 'mIU/L', ref_text: '0.4 - 4.2', flag: 'high' },
          { test_name: 'Vitamin D', test_key: 'vitamin_d', value_text: '16', unit: 'ng/mL', ref_text: '30 - 100', flag: 'low' },
          { test_name: 'Haemoglobin', test_key: 'haemoglobin', value_text: '11.8', unit: 'g/dL', ref_text: '12.0 - 15.5', flag: 'low' },
        ],
        confirmed: true,
        confirmed_at: '2026-05-05T09:00:00Z',
        edited_by_user: false,
        original_retained: true,
      },
    ],
    labSeries: {
      tsh: {
        test_key: 'tsh',
        display_name: 'TSH',
        unit: 'mIU/L',
        ref_low: 0.4,
        ref_high: 4.2,
        latest: { value: 3.2, date: '2026-11-14', flag: 'normal' },
        previous: { value: 5.1, date: '2026-08-10' },
        delta: -1.9,
        points: [
          { date: '2026-05-05', value: 6.0, flag: 'high', document_id: 'ananya-doc-lab-0' },
          { date: '2026-08-10', value: 5.1, flag: 'high', document_id: 'ananya-doc-lab-1' },
          { date: '2026-11-14', value: 3.2, flag: 'normal', document_id: 'ananya-doc-lab-2' },
        ],
      },
      vitamin_d: {
        test_key: 'vitamin_d',
        display_name: 'Vitamin D',
        unit: 'ng/mL',
        ref_low: 30,
        ref_high: 100,
        latest: { value: 28, date: '2026-11-14', flag: 'low' },
        previous: { value: 19, date: '2026-08-10' },
        delta: 9,
        points: [
          { date: '2026-05-05', value: 16, flag: 'low', document_id: 'ananya-doc-lab-0' },
          { date: '2026-08-10', value: 19, flag: 'low', document_id: 'ananya-doc-lab-1' },
          { date: '2026-11-14', value: 28, flag: 'low', document_id: 'ananya-doc-lab-2' },
        ],
      },
      haemoglobin: {
        test_key: 'haemoglobin',
        display_name: 'Haemoglobin',
        unit: 'g/dL',
        ref_low: 12.0,
        ref_high: 15.5,
        latest: { value: 12.6, date: '2026-11-14', flag: 'normal' },
        previous: { value: 12.2, date: '2026-08-10' },
        delta: 0.4,
        points: [
          { date: '2026-05-05', value: 11.8, flag: 'low', document_id: 'ananya-doc-lab-0' },
          { date: '2026-08-10', value: 12.2, flag: 'normal', document_id: 'ananya-doc-lab-1' },
          { date: '2026-11-14', value: 12.6, flag: 'normal', document_id: 'ananya-doc-lab-2' },
        ],
      },
    },
    labReports: [
      {
        document_id: 'ananya-doc-lab-2',
        date: '2026-11-14',
        report_name: 'Thyroid & Vitamin D Panel',
        key_tests: [
          { name: 'TSH', value: '3.2', unit: 'mIU/L', flag: 'normal' },
          { name: 'Vitamin D', value: '28', unit: 'ng/mL', flag: 'low' },
          { name: 'Haemoglobin', value: '12.6', unit: 'g/dL', flag: 'normal' },
        ],
        status: '1 out of range',
      },
      {
        document_id: 'ananya-doc-lab-1',
        date: '2026-08-10',
        report_name: 'Thyroid & Vitamin D Panel',
        key_tests: [
          { name: 'TSH', value: '5.1', unit: 'mIU/L', flag: 'high' },
          { name: 'Vitamin D', value: '19', unit: 'ng/mL', flag: 'low' },
          { name: 'Haemoglobin', value: '12.2', unit: 'g/dL', flag: 'normal' },
        ],
        status: '2 out of range',
      },
      {
        document_id: 'ananya-doc-lab-0',
        date: '2026-05-05',
        report_name: 'Baseline Thyroid & Vitamin Screen',
        key_tests: [
          { name: 'TSH', value: '6.0', unit: 'mIU/L', flag: 'high' },
          { name: 'Vitamin D', value: '16', unit: 'ng/mL', flag: 'low' },
          { name: 'Haemoglobin', value: '11.8', unit: 'g/dL', flag: 'low' },
        ],
        status: '3 out of range',
      },
    ],
    reminderPlans: [
      {
        id: 'ananya-plan-1',
        record_id: 'ananya-rec-1',
        drug_name: 'Levothyroxine',
        dose_text: '50 mcg',
        start_date: '2026-11-15',
        end_date: null,
        as_needed: false,
        active: true,
        source: 'prescription',
        times: [
          {
            id: 'a-rt-1',
            anchor: 'breakfast',
            relation: 'before',
            offset_minutes: 30,
            custom_time: null,
            days_of_week: null,
            enabled: true,
            resolved_time: '07:30',
          },
        ],
      },
      {
        id: 'ananya-plan-2',
        record_id: null,
        drug_name: 'Salbutamol Inhaler',
        dose_text: '100 mcg',
        start_date: '2026-11-15',
        end_date: null,
        as_needed: true,
        active: true,
        source: 'manual',
        times: [],
      },
    ],
    todayDoses: [
      {
        dose_id: 'ananya-dose-1',
        plan_id: 'ananya-plan-1',
        drug_name: 'Levothyroxine',
        dose_text: '50 mcg',
        label: 'Before Breakfast · 7:30 AM',
        scheduled_for: new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString(),
        status: 'taken',
        snoozed_until: null,
      },
    ],
    adherence: { taken: 7, due: 7, days: 7 },
    emergencyProfile: {
      blood_group: 'B+',
      allergies: ['Dust mites'],
      conditions: [{ label: 'Asthma', guidance_key: 'asthma' }],
      headline_condition_key: 'asthma',
      critical_medications: [
        { name: 'Levothyroxine', dose: '50 mcg' },
        { name: 'Salbutamol Inhaler', dose: '100 mcg' },
      ],
      notes: 'Carries reliever inhaler in handbag.',
      notify_on_scan: true,
      profile_updated_at: '2026-11-15T11:00:00Z',
    },
    contacts: [
      {
        id: 'ac-1',
        name: 'Kavita Rao',
        relation: 'Mother',
        email: 'kavita.demo@example.com',
        phone: '+91 90000 00021',
        telegram_chat_id: null,
        position: 1,
      },
    ],
    qr: {
      active: true,
      token: 'ananya-demo-qr-token',
      created_at: '2026-11-15T11:05:00Z',
      last_scanned_at: null,
      scan_count: 0,
      url: `${typeof window !== 'undefined' ? window.location.origin : 'http://localhost:5173'}/e/ananya-demo-qr-token`,
      qr_png_base64: null,
    },
    suggestions: [],
    shares: [],
    audit: [
      {
        id: 'ananya-aud-1',
        created_at: '2026-11-15T11:05:00Z',
        event_type: 'qr_generated',
        actor_type: 'owner',
        actor_label: 'Ananya Rao',
        details: {},
        ip_prefix: '103.21.x.x',
        result: 'success',
      },
    ],
  },
};

export function buildPublicEmergencyPayload(
  account: (typeof DEMO_USERS)[string]
): PublicEmergencyPayload {
  const parts = account.user.full_name.trim().split(/\s+/);
  const first_name = parts[0] || account.user.full_name;
  const surname_initial = parts.length > 1 ? parts[parts.length - 1][0].toUpperCase() : '';
  const profile = account.emergencyProfile;
  const headlineKey = profile.headline_condition_key;
  const headlineGuide = headlineKey ? FIRST_AID_GUIDANCE[headlineKey] : null;
  const guided = profile.conditions
    .map((c) => (c.guidance_key ? FIRST_AID_GUIDANCE[c.guidance_key] : null))
    .filter((g): g is NonNullable<typeof g> => Boolean(g));

  return {
    first_name,
    surname_initial,
    age: account.user.age,
    blood_group: profile.blood_group || 'Not set',
    blood_group_note: 'Patient-reported. Not for transfusion decisions.',
    headline: headlineGuide
      ? {
          key: headlineGuide.key,
          title: headlineGuide.display_name.toUpperCase(),
          text: headlineGuide.headline,
        }
      : null,
    allergies: profile.allergies,
    conditions: profile.conditions,
    medications: profile.critical_medications,
    guidance: guided,
    contacts: account.contacts.map((c) => ({
      name: c.name,
      relation: c.relation,
      phone: c.phone,
    })),
    notes: profile.notes,
    emergency_numbers: { general: '112', ambulance: '108' },
    updated_at: profile.profile_updated_at || new Date().toISOString(),
    entered_by: 'patient',
  };
}

export function buildDemoLabSummaries(account: (typeof DEMO_USERS)[string]): LabTestSummary[] {
  return Object.values(account.labSeries).map((s) => ({
    test_key: s.test_key,
    display_name: s.display_name,
    count: s.points.length,
    latest_value: s.latest?.value ?? s.points[s.points.length - 1]?.value ?? 0,
    latest_unit: s.unit,
    latest_flag: s.latest?.flag ?? s.points[s.points.length - 1]?.flag ?? 'unknown',
    latest_date: s.latest?.date ?? s.points[s.points.length - 1]?.date ?? '',
    ref_low: s.ref_low,
    ref_high: s.ref_high,
  }));
}

export function buildDemoSharePayload(
  account: (typeof DEMO_USERS)[string],
  recordIds: string[],
  expiresAt: string
): PublicSharePayload {
  const first_name = account.user.full_name.split(' ')[0];
  const records = account.records.filter((r) => recordIds.includes(r.id));
  const labKeys = new Set<string>();
  for (const rec of records) {
    for (const lv of rec.lab_values || []) {
      if (lv.test_key) labKeys.add(lv.test_key);
    }
  }
  const lab_series = Array.from(labKeys)
    .map((k) => account.labSeries[k])
    .filter(Boolean);

  return {
    first_name,
    age: account.user.age,
    expires_at: expiresAt,
    records,
    lab_series,
  };
}
