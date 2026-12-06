import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  FileWarning,
  Keyboard,
  Plus,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import { AssistedEntryForm } from '../../components/review/AssistedEntryForm';
import { DocumentViewer } from '../../components/review/DocumentViewer';
import { FieldWithConfidence } from '../../components/review/FieldWithConfidence';
import { HandwritingConsentDialog } from '../../components/review/HandwritingConsentDialog';
import { LabReviewPanel } from '../../components/review/LabReviewPanel';
import { PostConfirmRemindersModal } from '../../components/review/PostConfirmRemindersModal';
import { PrescriptionReviewPanel } from '../../components/review/PrescriptionReviewPanel';
import type {
  ActiveOverlayField,
  DocType,
  DocumentConfirmResponse,
  DocumentDetailResponse,
  LabFlag,
  OcrFieldValue,
  OcrLabItem,
  OcrPrescriptionFields,
  OcrPrescriptionItem,
  ReminderDefaultItem,
} from '../../components/review/types';

export interface ReviewPageProps {
  documentId: string;
  apiBase?: string;
  getAccessToken?: () => string | null;
  onNavigateAfterConfirm?: () => void;
  onNavigateAfterDiscard?: () => void;
}

function makeBlankField(flagged = false): OcrFieldValue {
  return {
    value: '',
    confidence: null,
    flagged,
    status: flagged ? 'needs_review' : 'not_specified',
    box: {},
  };
}

function makeBlankPrescriptionItem(): OcrPrescriptionItem {
  return {
    item_id: `manual-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    kind: 'prescription_item',
    fields: {
      drug_name: makeBlankField(true),
      strength: makeBlankField(true),
      frequency: makeBlankField(),
      duration: makeBlankField(),
      timing: makeBlankField(),
    },
  };
}

function makeBlankLabItem(): OcrLabItem {
  return {
    item_id: `manual-lab-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    test_name: makeBlankField(true),
    value: makeBlankField(true),
    unit: makeBlankField(),
    ref_range: makeBlankField(),
    flag: 'unknown',
  };
}

export const ReviewPage: React.FC<ReviewPageProps> = ({
  documentId,
  apiBase = '/api',
  getAccessToken,
  onNavigateAfterConfirm,
  onNavigateAfterDiscard,
}) => {
  const [doc, setDoc] = useState<DocumentDetailResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [currentPage, setCurrentPage] = useState(1);
  const [activeFieldKey, setActiveFieldKey] = useState<string | null>(null);
  const [checkedAllHandwritten, setCheckedAllHandwritten] = useState(false);
  const [showDiscardConfirm, setShowDiscardConfirm] = useState(false);
  const [showHwDialog, setShowHwDialog] = useState(false);
  const [confirmResult, setConfirmResult] = useState<DocumentConfirmResponse | null>(null);

  const inputRefs = useRef<Record<string, HTMLInputElement | null>>({});

  const registerInputRef = useCallback(
    (key: string) => (el: HTMLInputElement | null) => {
      inputRefs.current[key] = el;
    },
    [],
  );

  const authHeaders = useCallback((): Record<string, string> => {
    const token = getAccessToken?.();
    const headers: Record<string, string> = {};
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }
    return headers;
  }, [getAccessToken]);

  const fetchDocument = useCallback(async () => {
    setError(null);
    try {
      const res = await fetch(`${apiBase}/documents/${encodeURIComponent(documentId)}`, {
        headers: authHeaders(),
        credentials: 'include',
      });
      if (!res.ok) {
        throw new Error(res.status === 404 ? 'Document not found.' : 'Failed to load document.');
      }
      const data: DocumentDetailResponse = await res.json();
      setDoc(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load document.');
    } finally {
      setLoading(false);
    }
  }, [apiBase, authHeaders, documentId]);

  useEffect(() => {
    setLoading(true);
    fetchDocument();
  }, [fetchDocument]);

  // Poll while OCR is still processing
  useEffect(() => {
    if (!doc || doc.status !== 'processing') return;
    const timer = window.setTimeout(() => {
      fetchDocument();
    }, 1500);
    return () => window.clearTimeout(timer);
  }, [doc, fetchDocument]);

  const overlayFields = useMemo<ActiveOverlayField[]>(() => {
    if (!doc) return [];
    const list: ActiveOverlayField[] = [];
    const add = (key: string, label: string, f: OcrFieldValue) => {
      list.push({ key, label, flagged: f.flagged, box: f.box });
    };
    add('header.record_date', 'Date', doc.header.record_date);
    add('header.doctor_name', 'Doctor', doc.header.doctor_name);
    add('header.clinic_name', doc.doc_type === 'lab_report' ? 'Lab / Clinic' : 'Clinic', doc.header.clinic_name);

    doc.items.forEach((item, idx) => {
      add(`items.${idx}.drug_name`, `Medicine ${idx + 1} Drug`, item.fields.drug_name);
      add(`items.${idx}.strength`, `Medicine ${idx + 1} Strength`, item.fields.strength);
      add(`items.${idx}.frequency`, `Medicine ${idx + 1} Frequency`, item.fields.frequency);
      add(`items.${idx}.duration`, `Medicine ${idx + 1} Duration`, item.fields.duration);
      add(`items.${idx}.timing`, `Medicine ${idx + 1} Timing`, item.fields.timing);
    });

    doc.lab_items.forEach((row, idx) => {
      add(`lab.${idx}.test_name`, `Lab ${idx + 1} Test`, row.test_name);
      add(`lab.${idx}.value`, `Lab ${idx + 1} Result`, row.value);
      add(`lab.${idx}.unit`, `Lab ${idx + 1} Unit`, row.unit);
      add(`lab.${idx}.ref_range`, `Lab ${idx + 1} Range`, row.ref_range);
    });
    return list;
  }, [doc]);

  const flaggedKeys = useMemo(
    () => overlayFields.filter((f) => f.flagged).map((f) => f.key),
    [overlayFields],
  );

  const focusFieldKey = useCallback(
    (key: string) => {
      setActiveFieldKey(key);
      const ov = overlayFields.find((f) => f.key === key);
      if (ov?.box.page && ov.box.page >= 1) {
        setCurrentPage(ov.box.page);
      }
      const el = inputRefs.current[key];
      if (el) {
        el.focus();
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    },
    [overlayFields],
  );

  const handleNextFlagged = () => {
    if (flaggedKeys.length === 0) return;
    const currentIdx = activeFieldKey ? flaggedKeys.indexOf(activeFieldKey) : -1;
    const nextKey = flaggedKeys[(currentIdx + 1) % flaggedKeys.length];
    focusFieldKey(nextKey);
  };

  const updateHeaderField = (key: 'record_date' | 'doctor_name' | 'clinic_name', value: string) => {
    setDoc((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        header: {
          ...prev.header,
          [key]: { ...prev.header[key], value },
        },
      };
    });
  };

  const updatePrescriptionField = (
    idx: number,
    fieldName: keyof OcrPrescriptionFields,
    nextValue: string,
    opts?: { clearFlag?: boolean; text?: string | null },
  ) => {
    setDoc((prev) => {
      if (!prev) return prev;
      const items = [...prev.items];
      const target = items[idx];
      if (!target) return prev;
      const curField = target.fields[fieldName];
      const flagged = opts?.clearFlag && !prev.is_handwritten ? false : curField.flagged;
      items[idx] = {
        ...target,
        fields: {
          ...target.fields,
          [fieldName]: {
            ...curField,
            value: nextValue,
            confidence: nextValue.trim() ? curField.confidence : null,
            text: opts?.text !== undefined ? opts.text : curField.text,
            flagged,
            status: flagged
              ? 'needs_review'
              : nextValue.trim()
                ? 'extracted'
                : 'not_specified',
            suggestion: opts?.clearFlag ? null : curField.suggestion,
          },
        },
      };
      return { ...prev, items };
    });
  };

  const updateLabCell = (
    idx: number,
    col: 'test_name' | 'value' | 'unit' | 'ref_range',
    nextValue: string,
  ) => {
    setDoc((prev) => {
      if (!prev) return prev;
      const lab_items = [...prev.lab_items];
      const row = lab_items[idx];
      if (!row) return prev;
      lab_items[idx] = {
        ...row,
        [col]: {
          ...row[col],
          value: nextValue,
          confidence: nextValue.trim() ? row[col].confidence : null,
          status: row[col].flagged
            ? 'needs_review'
            : nextValue.trim()
              ? 'extracted'
              : 'not_specified',
        },
      };
      return { ...prev, lab_items };
    });
  };

  const updateLabFlag = (idx: number, nextFlag: LabFlag) => {
    setDoc((prev) => {
      if (!prev) return prev;
      const lab_items = [...prev.lab_items];
      if (!lab_items[idx]) return prev;
      lab_items[idx] = { ...lab_items[idx], flag: nextFlag };
      return { ...prev, lab_items };
    });
  };

  const handleAddItem = () => {
    setDoc((prev) => {
      if (!prev) return prev;
      if (prev.doc_type === 'lab_report') {
        return {
          ...prev,
          lab_items: [...prev.lab_items, makeBlankLabItem()],
        };
      }
      return {
        ...prev,
        doc_type: prev.doc_type === 'unknown' ? 'prescription' : prev.doc_type,
        items: [...prev.items, makeBlankPrescriptionItem()],
      };
    });
  };

  const handleSwitchManual = async () => {
    setSaving(true);
    setError(null);
    try {
      const res = await fetch(`${apiBase}/documents/${encodeURIComponent(documentId)}/manual`, {
        method: 'POST',
        headers: authHeaders(),
        credentials: 'include',
      });
      if (!res.ok) throw new Error('Could not switch to manual entry.');
      const nextDoc: DocumentDetailResponse = await res.json();
      const targetType: DocType = nextDoc.doc_type === 'lab_report' ? 'lab_report' : 'prescription';
      if (targetType === 'prescription' && nextDoc.items.length === 0) {
        nextDoc.items = [makeBlankPrescriptionItem()];
      }
      nextDoc.doc_type = targetType;
      setDoc(nextDoc);
      setShowHwDialog(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to switch to manual entry.');
    } finally {
      setSaving(false);
    }
  };

  const handleRetry = async (handwritten = false, consent = false) => {
    setSaving(true);
    setError(null);
    try {
      const res = await fetch(`${apiBase}/documents/${encodeURIComponent(documentId)}/retry`, {
        method: 'POST',
        headers: {
          ...authHeaders(),
          'Content-Type': 'application/json',
        },
        credentials: 'include',
        body: JSON.stringify({ handwritten, handwriting_consent: consent }),
      });
      if (res.status === 429) {
        setShowHwDialog(false);
        await handleSwitchManual();
        return;
      }
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.detail || 'Retry failed.');
      }
      setShowHwDialog(false);
      await fetchDocument();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Retry failed.');
    } finally {
      setSaving(false);
    }
  };

  const canConfirm = useMemo(() => {
    if (!doc || saving) return false;
    if (doc.doc_type !== 'prescription' && doc.doc_type !== 'lab_report') return false;
    if (doc.is_handwritten && !checkedAllHandwritten) return false;
    if (doc.doc_type === 'prescription') {
      if (doc.items.length === 0) return false;
      return doc.items.every(
        (it) => it.fields.drug_name.value.trim() !== '' && it.fields.strength.value.trim() !== '',
      );
    }
    if (doc.lab_items.length === 0) return false;
    return doc.lab_items.every(
      (lv) => lv.test_name.value.trim() !== '' && lv.value.value.trim() !== '',
    );
  }, [doc, saving, checkedAllHandwritten]);

  const handleConfirm = async () => {
    if (!doc || !canConfirm) return;
    setSaving(true);
    setError(null);
    try {
      const payload = {
        ...doc,
        checked_all: doc.is_handwritten ? checkedAllHandwritten : undefined,
      };
      const res = await fetch(`${apiBase}/documents/${encodeURIComponent(documentId)}/confirm`, {
        method: 'PUT',
        headers: {
          ...authHeaders(),
          'Content-Type': 'application/json',
        },
        credentials: 'include',
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.detail || 'Validation failed while confirming record.');
      }
      const result: DocumentConfirmResponse = await res.json();
      setConfirmResult(result);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to confirm record.');
    } finally {
      setSaving(false);
    }
  };

  const handleDiscard = async () => {
    setSaving(true);
    setError(null);
    try {
      const res = await fetch(`${apiBase}/documents/${encodeURIComponent(documentId)}`, {
        method: 'DELETE',
        headers: authHeaders(),
        credentials: 'include',
      });
      if (!res.ok) throw new Error('Could not discard document.');
      setShowDiscardConfirm(false);
      onNavigateAfterDiscard?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to discard document.');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveReminders = async (selected: ReminderDefaultItem[]) => {
    const res = await fetch(`${apiBase}/reminders/plans`, {
      method: 'POST',
      headers: {
        ...authHeaders(),
        'Content-Type': 'application/json',
      },
      credentials: 'include',
      body: JSON.stringify(
        selected.map((d) => ({
          record_id: d.record_id,
          drug_name: d.drug_name,
          dose_text: d.dose_text,
          start_date: d.start_date,
          end_date: d.end_date,
          as_needed: d.as_needed,
          times: d.times,
        })),
      ),
    });
    if (!res.ok) {
      throw new Error('Could not save reminder plans.');
    }
    setConfirmResult(null);
    onNavigateAfterConfirm?.();
  };

  if (loading) {
    return (
      <div className="mx-auto max-w-[1100px] p-6">
        <div className="h-10 w-64 animate-pulse rounded-lg bg-border/60 mb-4" />
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          <div className="h-[520px] animate-pulse rounded-xl bg-border/50" />
          <div className="h-[520px] animate-pulse rounded-xl bg-border/50" />
        </div>
      </div>
    );
  }

  if (error && !doc) {
    return (
      <div className="mx-auto max-w-[1100px] p-6">
        <div className="rounded-xl border border-danger bg-danger-soft p-6 text-sm text-danger">
          {error}
        </div>
      </div>
    );
  }

  if (!doc) return null;

  const isManual = doc.ocr_method === 'manual';
  const manualFallbackWarning = doc.warnings.find((w) =>
    w.toLowerCase().includes("couldn't read the handwriting"),
  );

  return (
    <div className="mx-auto max-w-[1100px] pb-24">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-text">
            {isManual ? 'Assisted Manual Entry' : 'Review Extracted Record'}
          </h1>
          <p className="text-sm text-muted">
            Compare the extracted values against the original image and confirm to save.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {flaggedKeys.length > 0 ? (
            <>
              <span className="inline-flex items-center gap-1.5 rounded-full border border-warning bg-warning-soft px-3 py-1.5 text-xs font-semibold text-warning">
                <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
                {flaggedKeys.length} field{flaggedKeys.length === 1 ? '' : 's'} need your check
              </span>
              <button
                type="button"
                onClick={handleNextFlagged}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-warning bg-surface px-3 py-2 text-xs font-semibold text-text hover:bg-warning-soft focus:outline-none focus:ring-2 focus:ring-primary"
              >
                Next flagged field
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </>
          ) : (
            doc.status === 'needs_review' && (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-success bg-success-soft px-3 py-1.5 text-xs font-semibold text-success">
                <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                Ready for final confirmation
              </span>
            )
          )}
        </div>
      </div>

      {doc.status === 'processing' && (
        <div className="mb-4 rounded-xl border border-primary/30 bg-primary-soft px-4 py-3 text-sm text-primary">
          Reading your document... This page refreshes automatically when ready.
        </div>
      )}

      {doc.status === 'failed' && (
        <div className="mb-6 rounded-xl border border-danger bg-danger-soft p-5">
          <div className="flex items-start gap-3">
            <FileWarning className="mt-0.5 h-5 w-5 text-danger" aria-hidden="true" />
            <div className="space-y-3">
              <div>
                <h2 className="text-base font-semibold text-text">We couldn&apos;t read this document</h2>
                <p className="text-sm text-muted">
                  Try brighter lighting, flatten the page, try consented handwriting reading, or enter the fields manually beside the photo.
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => handleRetry(false, false)}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-border bg-surface px-4 py-2 text-sm font-medium text-text hover:bg-bg focus:outline-none focus:ring-2 focus:ring-primary"
                >
                  <RefreshCw className="h-4 w-4" aria-hidden="true" />
                  Retry printed OCR
                </button>
                <button
                  type="button"
                  onClick={() => setShowHwDialog(true)}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-primary bg-surface px-4 py-2 text-sm font-medium text-primary hover:bg-primary-soft focus:outline-none focus:ring-2 focus:ring-primary"
                >
                  Try as handwritten
                </button>
                <button
                  type="button"
                  onClick={handleSwitchManual}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-white hover:bg-primary-dark focus:outline-none focus:ring-2 focus:ring-primary"
                >
                  <Keyboard className="h-4 w-4" aria-hidden="true" />
                  Enter manually
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {doc.is_handwritten && (
        <div
          role="alert"
          className="mb-4 flex items-center gap-2 rounded-xl border border-warning bg-warning-soft px-4 py-3 text-sm font-medium text-text"
        >
          <AlertTriangle className="h-4 w-4 shrink-0 text-warning" aria-hidden="true" />
          <span>Handwriting reading is less accurate. Please check every field.</span>
        </div>
      )}

      {doc.warnings
        .filter((w) => !w.toLowerCase().includes("couldn't read the handwriting") && !w.toLowerCase().includes('handwriting reading is less accurate'))
        .map((warning) => (
          <div
            key={warning}
            className="mb-3 rounded-xl border border-warning/50 bg-warning-soft px-4 py-2.5 text-sm text-text"
          >
            {warning}
          </div>
        ))}

      {error && (
        <div className="mb-4 rounded-xl border border-danger bg-danger-soft px-4 py-3 text-sm text-danger">
          {error}
        </div>
      )}

      {/* Two-column layout matching reference s5-review.png (centre original + right extracted form) */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <div className="lg:sticky lg:top-4 lg:self-start">
          <DocumentViewer
            documentId={doc.id}
            pageCount={doc.page_count}
            currentPage={currentPage}
            onPageChange={setCurrentPage}
            overlays={overlayFields}
            activeFieldKey={activeFieldKey}
            onSelectOverlay={focusFieldKey}
            getAccessToken={getAccessToken}
            apiBase={apiBase}
          />
        </div>

        <div className="space-y-4">
          <div className="rounded-xl border border-border bg-surface p-4 shadow-sm space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-base font-semibold text-text">Document details</h2>
              <select
                value={doc.doc_type}
                aria-label="Document type"
                onChange={(e) => setDoc((prev) => (prev ? { ...prev, doc_type: e.target.value } : prev))}
                className="min-h-[44px] rounded-lg border border-border bg-bg px-3 py-1.5 text-sm font-medium text-text focus:outline-none focus:ring-2 focus:ring-primary"
              >
                <option value="unknown">Choose document type...</option>
                <option value="prescription">Prescription</option>
                <option value="lab_report">Lab report</option>
              </select>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <FieldWithConfidence
                fieldKey="header.record_date"
                label={doc.doc_type === 'lab_report' ? 'Sample date' : 'Date'}
                placeholder="YYYY-MM-DD"
                field={doc.header.record_date}
                isActive={activeFieldKey === 'header.record_date'}
                inputRef={registerInputRef('header.record_date')}
                onFocus={() => setActiveFieldKey('header.record_date')}
                onChange={(v) => updateHeaderField('record_date', v)}
              />

              <FieldWithConfidence
                fieldKey="header.clinic_name"
                label={doc.doc_type === 'lab_report' ? 'Lab name' : 'Clinic / Hospital'}
                placeholder={doc.doc_type === 'lab_report' ? 'Laboratory name' : 'Clinic name'}
                field={doc.header.clinic_name}
                isActive={activeFieldKey === 'header.clinic_name'}
                inputRef={registerInputRef('header.clinic_name')}
                onFocus={() => setActiveFieldKey('header.clinic_name')}
                onChange={(v) => updateHeaderField('clinic_name', v)}
              />

              {doc.doc_type !== 'lab_report' && (
                <div className="sm:col-span-2">
                  <FieldWithConfidence
                    fieldKey="header.doctor_name"
                    label="Doctor"
                    placeholder="Dr. Name"
                    field={doc.header.doctor_name}
                    isActive={activeFieldKey === 'header.doctor_name'}
                    inputRef={registerInputRef('header.doctor_name')}
                    onFocus={() => setActiveFieldKey('header.doctor_name')}
                    onChange={(v) => updateHeaderField('doctor_name', v)}
                  />
                </div>
              )}
            </div>
          </div>

          {isManual && doc.doc_type !== 'lab_report' ? (
            <AssistedEntryForm
              items={doc.items}
              fallbackMessage={manualFallbackWarning ?? null}
              onUpdateField={updatePrescriptionField}
              onAddMedicine={handleAddItem}
              onRemoveMedicine={(idx) =>
                setDoc((prev) =>
                  prev ? { ...prev, items: prev.items.filter((_, i) => i !== idx) } : prev,
                )
              }
            />
          ) : doc.doc_type === 'lab_report' ? (
            <LabReviewPanel
              labItems={doc.lab_items}
              activeFieldKey={activeFieldKey}
              registerInputRef={registerInputRef}
              onFocusField={setActiveFieldKey}
              onUpdateCell={updateLabCell}
              onUpdateFlag={updateLabFlag}
              onRemoveRow={(idx) =>
                setDoc((prev) =>
                  prev ? { ...prev, lab_items: prev.lab_items.filter((_, i) => i !== idx) } : prev,
                )
              }
            />
          ) : (
            <PrescriptionReviewPanel
              items={doc.items}
              activeFieldKey={activeFieldKey}
              registerInputRef={registerInputRef}
              onFocusField={setActiveFieldKey}
              onUpdateField={updatePrescriptionField}
              onRemoveItem={(idx) =>
                setDoc((prev) =>
                  prev ? { ...prev, items: prev.items.filter((_, i) => i !== idx) } : prev,
                )
              }
            />
          )}
        </div>
      </div>

      {/* Sticky footer */}
      <div className="fixed bottom-0 left-0 right-0 z-30 border-t border-border bg-surface/95 backdrop-blur px-4 py-3">
        <div className="mx-auto flex max-w-[1100px] flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={saving}
              onClick={() => setShowDiscardConfirm(true)}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-border bg-surface px-3.5 py-2 text-sm font-medium text-danger hover:bg-danger-soft focus:outline-none focus:ring-2 focus:ring-primary"
            >
              <Trash2 className="h-4 w-4" aria-hidden="true" />
              Discard
            </button>

            {!isManual && (
              <button
                type="button"
                disabled={saving}
                onClick={handleAddItem}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-border bg-surface px-3.5 py-2 text-sm font-medium text-text hover:bg-bg focus:outline-none focus:ring-2 focus:ring-primary"
              >
                <Plus className="h-4 w-4" aria-hidden="true" />
                Add item manually
              </button>
            )}

            {!isManual && doc.status !== 'confirmed' && (
              <button
                type="button"
                disabled={saving}
                onClick={handleSwitchManual}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-border bg-surface px-3.5 py-2 text-sm font-medium text-muted hover:text-text focus:outline-none focus:ring-2 focus:ring-primary"
              >
                <Keyboard className="h-4 w-4" aria-hidden="true" />
                Enter manually
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-3">
            {doc.is_handwritten && (
              <label className="flex min-h-[44px] cursor-pointer items-center gap-2 text-xs font-medium text-text">
                <input
                  type="checkbox"
                  checked={checkedAllHandwritten}
                  onChange={(e) => setCheckedAllHandwritten(e.target.checked)}
                  className="h-4 w-4 rounded border-border text-primary focus:ring-primary"
                />
                <span>I checked every field against the original</span>
              </label>
            )}

            <button
              type="button"
              disabled={!canConfirm}
              onClick={handleConfirm}
              className="min-h-[44px] rounded-lg bg-primary px-5 py-2 text-sm font-semibold text-white hover:bg-primary-dark disabled:opacity-50 focus:outline-none focus:ring-2 focus:ring-primary"
            >
              {saving ? 'Confirming...' : 'Confirm record'}
            </button>
          </div>
        </div>
      </div>

      {/* Discard confirmation dialog */}
      {showDiscardConfirm && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="discard-dialog-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-text/50 p-4"
        >
          <div className="w-full max-w-sm rounded-xl border border-border bg-surface p-6 shadow-xl">
            <h2 id="discard-dialog-title" className="mb-2 text-lg font-semibold text-text">
              Discard this document?
            </h2>
            <p className="mb-5 text-sm text-muted">
              This will permanently remove the uploaded file and any unconfirmed extracted fields.
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowDiscardConfirm(false)}
                className="min-h-[44px] rounded-lg border border-border bg-surface px-4 py-2 text-sm font-medium text-text hover:bg-bg focus:outline-none focus:ring-2 focus:ring-primary"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={handleDiscard}
                className="min-h-[44px] rounded-lg bg-danger px-4 py-2 text-sm font-semibold text-white hover:opacity-90 focus:outline-none focus:ring-2 focus:ring-primary"
              >
                Discard
              </button>
            </div>
          </div>
        </div>
      )}

      <HandwritingConsentDialog
        open={showHwDialog}
        busy={saving}
        onSendAndRead={() => handleRetry(true, true)}
        onEnterManually={handleSwitchManual}
        onCancel={() => setShowHwDialog(false)}
      />

      <PostConfirmRemindersModal
        open={confirmResult !== null}
        defaults={confirmResult?.reminder_defaults ?? []}
        isHandwritten={doc.is_handwritten}
        suggestionsCreated={confirmResult?.suggestions_created ?? 0}
        onSaveReminders={handleSaveReminders}
        onSkip={() => {
          setConfirmResult(null);
          onNavigateAfterConfirm?.();
        }}
      />
    </div>
  );
};

export default ReviewPage;
