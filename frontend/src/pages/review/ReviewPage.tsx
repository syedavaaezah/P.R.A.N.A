import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowDown,
  CheckCircle2,
  Plus,
  Sparkles,
  Trash2,
  FilePenLine,
} from 'lucide-react';
import type {
  DocumentDetail,
  ExtractedField,
  LabReviewItem,
  LabFlag,
  PrescriptionReviewItem,
  ReminderPlanInput,
} from '../../api/types';
import { api, ApiError, fetchAuthenticatedBlobUrl } from '../../api/client';
import { COMMON_DRUGS } from '../../api/mockData';
import { Badge, Button, Card, ConfirmDialog, Input, Select, Skeleton } from '../../components/ui';
import { ImageViewer, type OverlayBox } from '../../components/review/ImageViewer';
import { ReminderEditorModal } from '../../components/reminders/ReminderEditorModal';
import { useToast } from '../../components/ui/ToastContext';

const FREQUENCY_PRESETS = [
  { code: '1-0-0', label: '1-0-0 (Once daily)' },
  { code: '1-0-1', label: '1-0-1 (Twice daily)' },
  { code: '1-1-1', label: '1-1-1 (Thrice daily)' },
  { code: 'HS', label: 'At night (HS)' },
  { code: 'SOS', label: 'As needed (SOS)' },
];

function makeBlankField(required = false): ExtractedField {
  return {
    value: '',
    confidence: null,
    flagged: required,
    status: required ? 'needs_review' : 'not_specified',
  };
}

function makeBlankPrescriptionItem(): PrescriptionReviewItem {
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

function makeBlankLabItem(): LabReviewItem {
  return {
    item_id: `manual-lab-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    test_name: makeBlankField(true),
    value: makeBlankField(true),
    unit: makeBlankField(),
    ref_range: makeBlankField(),
    flag: 'unknown',
  };
}

function makeEditedHeaderField(
  value: string,
  previous: ExtractedField | undefined,
  handwritten: boolean
): ExtractedField {
  const hasValue = Boolean(value.trim());
  const flagged = handwritten && hasValue;
  return {
    ...(previous ?? {}),
    value,
    confidence: hasValue ? previous?.confidence ?? (handwritten ? null : 1) : null,
    flagged,
    status: flagged ? 'needs_review' : hasValue ? 'extracted' : 'not_specified',
  };
}

function FieldConfidenceLabel({
  label,
  field,
  required,
  manualMode,
}: {
  label: string;
  field: ExtractedField;
  required?: boolean;
  manualMode?: boolean;
}) {
  const isNotSpecified =
    field.status === 'not_specified' ||
    (!field.value.trim() && field.confidence == null && !field.flagged);
  const pct = field.confidence == null ? null : Math.round(field.confidence * 100);
  return (
    <div className="flex items-center justify-between gap-2 mb-1">
      <span className="text-[12px] font-medium text-text">
        {label} {required && <span className="text-danger">*</span>}
      </span>
      {manualMode ? null : field.flagged ? (
        <span className="inline-flex items-center gap-1 rounded-full bg-warning-soft text-warning border border-amber-200 px-2 py-0.5 text-[11px] font-semibold">
          <AlertTriangle className="w-3 h-3" /> Check this ({pct == null ? 'N/A' : `${pct}%`})
        </span>
      ) : isNotSpecified ? (
        <span className="inline-flex items-center gap-1 text-[11px] text-muted">
          <span className="w-2 h-2 rounded-full bg-muted" /> Not specified
        </span>
      ) : (
        <span className="inline-flex items-center gap-1 text-[11px] text-muted">
          <span className="w-2 h-2 rounded-full bg-success" /> {pct == null ? 'N/A' : `${pct}%`}
        </span>
      )}
    </div>
  );
}

export function ReviewPage() {
  const { id } = useParams<{ id: string }>();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const { showToast } = useToast();

  const [doc, setDoc] = useState<DocumentDetail | null>(null);
  const [imageUrl, setImageUrl] = useState('');
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [activeFieldId, setActiveFieldId] = useState<string | null>(null);
  const [checkedAll, setCheckedAll] = useState(false);
  const [discardOpen, setDiscardOpen] = useState(false);
  const [reminderDefaults, setReminderDefaults] = useState<ReminderPlanInput[] | null>(null);
  const [focusedDrugItemId, setFocusedDrugItemId] = useState<string | null>(null);
  const fieldRefs = useRef<Record<string, HTMLInputElement | null>>({});

  const isFallbackManual = searchParams.get('fallback') === '1';

  useEffect(() => {
    if (!id) return;
    setLoading(true);
    Promise.all([
      api.getDocument(id),
      fetchAuthenticatedBlobUrl(`/documents/${id}/file?page=${page}`).catch(() => ''),
    ])
      .then(([detail, img]) => {
        setDoc(detail);
        setImageUrl(img);
      })
      .catch(() => {
        showToast('Document could not be loaded.', 'error');
      })
      .finally(() => setLoading(false));
  }, [id, page, showToast]);

  const isManualMode = doc?.ocr_method === 'manual' || searchParams.get('mode') === 'manual';
  const isHandwritten = Boolean(doc?.is_handwritten);

  const flaggedEntries = useMemo(() => {
    if (!doc || isManualMode) return [] as Array<{ id: string; label: string }>;
    const list: Array<{ id: string; label: string }> = [];
    if (doc.header.record_date.flagged) list.push({ id: 'header.record_date', label: 'Date' });
    doc.items.forEach((item, idx) => {
      (['drug_name', 'strength', 'frequency', 'duration', 'timing'] as const).forEach((key) => {
        if (item.fields[key]?.flagged) {
          list.push({ id: `${item.item_id}.${key}`, label: `${key} #${idx + 1}` });
        }
      });
    });
    doc.lab_items.forEach((li) => {
      if (li.test_name.flagged) list.push({ id: `${li.item_id}.test_name`, label: 'Test name' });
      if (li.value.flagged) list.push({ id: `${li.item_id}.value`, label: 'Value' });
      if (li.unit.flagged) list.push({ id: `${li.item_id}.unit`, label: 'Unit' });
      if (li.ref_range.flagged) list.push({ id: `${li.item_id}.ref_range`, label: 'Ref range' });
    });
    return list;
  }, [doc, isManualMode]);

  const overlays = useMemo<OverlayBox[]>(() => {
    if (!doc) return [];
    const list: OverlayBox[] = [];
    if (doc.header.record_date.box) {
      list.push({
        id: 'header.record_date',
        label: 'Date',
        box: doc.header.record_date.box,
        flagged: doc.header.record_date.flagged,
      });
    }
    doc.items.forEach((item) => {
      (['drug_name', 'strength', 'frequency', 'duration', 'timing'] as const).forEach((key) => {
        const f = item.fields[key];
        if (f?.box) {
          list.push({
            id: `${item.item_id}.${key}`,
            label: f.value,
            box: f.box,
            flagged: f.flagged,
          });
        }
      });
    });
    doc.lab_items.forEach((li) => {
      (['test_name', 'value', 'unit', 'ref_range'] as const).forEach((key) => {
        const f = li[key];
        if (f?.box) {
          list.push({
            id: `${li.item_id}.${key}`,
            label: f.value,
            box: f.box,
            flagged: f.flagged,
          });
        }
      });
    });
    return list;
  }, [doc]);

  const jumpToNextFlagged = () => {
    if (flaggedEntries.length === 0) return;
    const currentIdx = flaggedEntries.findIndex((f) => f.id === activeFieldId);
    const next = flaggedEntries[(currentIdx + 1) % flaggedEntries.length];
    setActiveFieldId(next.id);
    const el = fieldRefs.current[next.id];
    if (el) {
      el.focus();
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  };

  const updateRxField = (
    itemId: string,
    key: 'drug_name' | 'strength' | 'frequency' | 'duration' | 'timing',
    value: string,
    markChecked = false
  ) => {
    if (!doc) return;
    setDoc({
      ...doc,
      items: doc.items.map((item) => {
        if (item.item_id !== itemId) return item;
        const current = item.fields[key];
        const hasValue = Boolean(value.trim());
        const flagged = markChecked && !isHandwritten ? false : current.flagged;
        return {
          ...item,
          fields: {
            ...item.fields,
            [key]: {
              ...current,
              value,
              confidence: hasValue ? current.confidence : null,
              flagged,
              status: flagged ? 'needs_review' : hasValue ? 'extracted' : 'not_specified',
              suggestion: markChecked ? undefined : current.suggestion,
            },
          },
        };
      }),
    });
  };

  const updateLabField = (
    itemId: string,
    key: 'test_name' | 'value' | 'unit' | 'ref_range',
    value: string
  ) => {
    if (!doc) return;
    setDoc({
      ...doc,
      lab_items: doc.lab_items.map((li) => {
        if (li.item_id !== itemId) return li;
        const hasValue = Boolean(value.trim());
        const flagged = li[key].flagged;
        return {
          ...li,
          [key]: {
            ...li[key],
            value,
            confidence: hasValue ? li[key].confidence : null,
            flagged,
            status: flagged ? 'needs_review' : hasValue ? 'extracted' : 'not_specified',
          },
        };
      }),
    });
  };

  const addManualItem = () => {
    if (!doc) return;
    if (doc.doc_type === 'lab_report') {
      setDoc({
        ...doc,
        lab_items: [...doc.lab_items, makeBlankLabItem()],
      });
    } else {
      setDoc({
        ...doc,
        items: [...doc.items, makeBlankPrescriptionItem()],
      });
    }
  };

  const switchToManual = async () => {
    if (!id) return;
    const skeleton = await api.manualDocument(id);
    const targetType = skeleton.doc_type === 'lab_report' ? 'lab_report' : 'prescription';
    if (targetType === 'prescription' && skeleton.items.length === 0) {
      skeleton.items = [makeBlankPrescriptionItem()];
    }
    skeleton.doc_type = targetType;
    setDoc(skeleton);
  };

  const requiredValid = useMemo(() => {
    if (!doc) return false;
    if (isHandwritten && !checkedAll) return false;
    if (doc.doc_type === 'lab_report') {
      return (
        doc.lab_items.length > 0 &&
        doc.lab_items.every((li) => li.test_name.value.trim() && li.value.value.trim())
      );
    }
    return (
      doc.items.length > 0 &&
      doc.items.every((it) => it.fields.drug_name.value.trim() && it.fields.strength.value.trim())
    );
  }, [doc, isHandwritten, checkedAll]);

  const handleConfirm = async () => {
    if (!doc || !id || !requiredValid) return;
    setSaving(true);
    try {
      const res = await api.confirmDocument(id, {
        ...doc,
        checked_all: isHandwritten ? checkedAll : undefined,
      });
      showToast('Record confirmed and added to your timeline.');
      if (doc.doc_type !== 'lab_report' && res.reminder_defaults.length > 0) {
        setReminderDefaults(res.reminder_defaults);
      } else {
        navigate('/records?tab=timeline');
      }
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : 'Could not confirm record.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleDiscard = async () => {
    if (!id) return;
    await api.deleteDocument(id);
    showToast('Document discarded.', 'info');
    navigate('/records');
  };

  if (loading || !doc) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-10 w-64" />
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <Skeleton className="h-[500px]" />
          <Skeleton className="h-[500px]" />
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4 pb-28">
      {/* Top bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <Button size="sm" variant="ghost" onClick={() => navigate('/records')}>
            <ArrowLeft className="w-4 h-4" /> Back
          </Button>
          <div>
            <h1 className="text-[22px] font-bold text-text">
              {isManualMode ? 'Assisted manual entry' : 'Review extracted fields'}
            </h1>
            <p className="text-[13px] text-muted">
              {isManualMode
                ? 'Enter the prescription or lab details beside the photo.'
                : 'Verify amber low-confidence fields beside the original document before confirming.'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {!isManualMode && (
            <Button size="sm" variant="secondary" onClick={switchToManual}>
              <FilePenLine className="w-4 h-4" /> Enter manually
            </Button>
          )}
          {!isManualMode && flaggedEntries.length > 0 && (
            <>
              <Badge tone="warning">
                <AlertTriangle className="w-3.5 h-3.5" /> {flaggedEntries.length} field
                {flaggedEntries.length > 1 ? 's' : ''} need your check
              </Badge>
              <Button size="sm" variant="secondary" onClick={jumpToNextFlagged}>
                Next flagged field <ArrowDown className="w-3.5 h-3.5" />
              </Button>
            </>
          )}
          {!isManualMode && flaggedEntries.length === 0 && (
            <Badge tone="success">
              <CheckCircle2 className="w-3.5 h-3.5" /> All fields clear
            </Badge>
          )}
        </div>
      </div>

      {/* Handwritten or fallback banners */}
      {isHandwritten && (
        <div className="rounded-xl bg-warning-soft border border-amber-300 px-4 py-3 text-[13px] font-medium text-warning flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>Handwriting reading is less accurate. Please check every field.</span>
        </div>
      )}

      {isFallbackManual && (
        <div className="rounded-xl bg-primary-soft border border-cyan-200 px-4 py-3 text-[13px] font-medium text-primary">
          We couldn’t read the handwriting. Enter it here with the photo beside it.
        </div>
      )}

      {!isHandwritten && doc.warnings.length > 0 && (
        <div className="rounded-xl bg-warning-soft border border-amber-200 px-4 py-2.5 text-[13px] text-warning flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>{doc.warnings.join(' ')}</span>
        </div>
      )}

      {/* Split-pane review / manual entry workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div className="lg:col-span-6 lg:sticky lg:top-4">
          <ImageViewer
            src={imageUrl}
            alt="Original uploaded medical document"
            pageCount={doc.page_count}
            currentPage={page}
            onPageChange={setPage}
            overlays={overlays}
            activeOverlayId={activeFieldId}
          />
        </div>

        <div className="lg:col-span-6 space-y-4">
          {/* Header card */}
          <Card className="p-4 space-y-3">
            <h2 className="text-[15px] font-semibold text-text">Document header</h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <Select
                label="Document type"
                value={doc.doc_type}
                onChange={(e) =>
                  setDoc({ ...doc, doc_type: e.target.value as DocumentDetail['doc_type'] })
                }
              >
                <option value="prescription">Prescription</option>
                <option value="lab_report">Lab report</option>
              </Select>
              <Input
                label="Date"
                type="date"
                value={doc.header.record_date.value}
                onFocus={() => setActiveFieldId('header.record_date')}
                onChange={(e) =>
                  setDoc({
                    ...doc,
                    header: {
                      ...doc.header,
                      record_date: makeEditedHeaderField(
                        e.target.value,
                        doc.header.record_date,
                        isHandwritten
                      ),
                    },
                  })
                }
              />
              {doc.doc_type === 'lab_report' ? (
                <>
                  <Input
                    label="Report name"
                    value={doc.header.report_name?.value || ''}
                    onChange={(e) =>
                      setDoc({
                        ...doc,
                        header: {
                          ...doc.header,
                          report_name: makeEditedHeaderField(
                            e.target.value,
                            doc.header.report_name,
                            isHandwritten
                          ),
                        },
                      })
                    }
                  />
                  <Input
                    label="Laboratory name"
                    value={doc.header.lab_name?.value || ''}
                    onChange={(e) =>
                      setDoc({
                        ...doc,
                        header: {
                          ...doc.header,
                          lab_name: makeEditedHeaderField(
                            e.target.value,
                            doc.header.lab_name,
                            isHandwritten
                          ),
                        },
                      })
                    }
                  />
                </>
              ) : (
                <>
                  <Input
                    label="Doctor name"
                    value={doc.header.doctor_name?.value || ''}
                    onChange={(e) =>
                      setDoc({
                        ...doc,
                        header: {
                          ...doc.header,
                          doctor_name: makeEditedHeaderField(
                            e.target.value,
                            doc.header.doctor_name,
                            isHandwritten
                          ),
                        },
                      })
                    }
                  />
                  <Input
                    label="Clinic / Hospital"
                    value={doc.header.clinic_name?.value || ''}
                    onChange={(e) =>
                      setDoc({
                        ...doc,
                        header: {
                          ...doc.header,
                          clinic_name: makeEditedHeaderField(
                            e.target.value,
                            doc.header.clinic_name,
                            isHandwritten
                          ),
                        },
                      })
                    }
                  />
                </>
              )}
            </div>
          </Card>

          {/* Items: Prescription or Lab */}
          {doc.doc_type !== 'lab_report' ? (
            <div className="space-y-3">
              {doc.items.map((item, idx) => {
                const drugVal = item.fields.drug_name.value;
                const drugMatches =
                  focusedDrugItemId === item.item_id && drugVal.trim().length >= 1
                    ? COMMON_DRUGS.filter(
                        (d) =>
                          d.toLowerCase().includes(drugVal.toLowerCase()) &&
                          d.toLowerCase() !== drugVal.toLowerCase()
                      ).slice(0, 5)
                    : [];

                return (
                  <Card key={item.item_id} className="p-4 space-y-3">
                    <div className="flex items-center justify-between">
                      <h3 className="text-[15px] font-semibold text-text">Medicine #{idx + 1}</h3>
                      <button
                        type="button"
                        onClick={() =>
                          setDoc({
                            ...doc,
                            items: doc.items.filter((x) => x.item_id !== item.item_id),
                          })
                        }
                        aria-label="Remove medicine"
                        className="p-1.5 rounded-lg text-muted hover:text-danger hover:bg-danger-soft cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>

                    {/* Drug name + autocomplete + Did you mean */}
                    <div className="relative">
                      <FieldConfidenceLabel
                        label="Drug name"
                        field={item.fields.drug_name}
                        required
                        manualMode={isManualMode}
                      />
                      <input
                        ref={(el) => {
                          fieldRefs.current[`${item.item_id}.drug_name`] = el;
                        }}
                        type="text"
                        value={drugVal}
                        placeholder="Type medicine name…"
                        onFocus={() => {
                          setActiveFieldId(`${item.item_id}.drug_name`);
                          setFocusedDrugItemId(item.item_id);
                        }}
                        onBlur={() => {
                          setTimeout(() => setFocusedDrugItemId(null), 150);
                        }}
                        onChange={(e) => updateRxField(item.item_id, 'drug_name', e.target.value, true)}
                        className={`w-full rounded-lg border px-3 py-2 text-[14px] min-h-[42px] ${
                          item.fields.drug_name.flagged
                            ? 'bg-warning-soft border-amber-400'
                            : item.fields.drug_name.status === 'not_specified'
                              ? 'bg-bg border-border'
                              : 'bg-surface border-border'
                        }`}
                      />
                      {drugMatches.length > 0 && (
                        <div className="absolute z-20 left-0 right-0 mt-1 rounded-xl border border-border bg-surface shadow-lg py-1">
                          {drugMatches.map((match) => (
                            <button
                              key={match}
                              type="button"
                              onMouseDown={(e) => {
                                e.preventDefault();
                                updateRxField(item.item_id, 'drug_name', match, true);
                                setFocusedDrugItemId(null);
                              }}
                              className="w-full text-left px-3 py-2 text-[13px] hover:bg-primary-soft hover:text-primary cursor-pointer"
                            >
                              {match}
                            </button>
                          ))}
                        </div>
                      )}

                      {item.fields.drug_name.suggestion &&
                        item.fields.drug_name.suggestion !== item.fields.drug_name.value && (
                          <div className="mt-2 rounded-lg bg-primary-soft border border-cyan-200 px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-[13px]">
                            <span className="flex items-center gap-1.5">
                              <Sparkles className="w-4 h-4 text-primary" />
                              Did you mean <strong>{item.fields.drug_name.suggestion}</strong>?
                            </span>
                            <div className="flex gap-1.5">
                              <Button
                                size="sm"
                                onClick={() =>
                                  updateRxField(
                                    item.item_id,
                                    'drug_name',
                                    item.fields.drug_name.suggestion || '',
                                    true
                                  )
                                }
                              >
                                Accept
                              </Button>
                              <Button
                                size="sm"
                                variant="ghost"
                                onClick={() =>
                                  updateRxField(item.item_id, 'drug_name', item.fields.drug_name.value, true)
                                }
                              >
                                Keep mine
                              </Button>
                            </div>
                          </div>
                        )}
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      {(['strength', 'frequency', 'duration', 'timing'] as const).map((key) => {
                        const f = item.fields[key];
                        const labels = {
                          strength: 'Dose / Strength',
                          frequency: 'Frequency',
                          duration: 'Duration',
                          timing: 'Timing',
                        };
                        return (
                          <div key={key}>
                            <FieldConfidenceLabel
                              label={labels[key]}
                              field={f}
                              required={key === 'strength'}
                              manualMode={isManualMode}
                            />
                            <input
                              ref={(el) => {
                                fieldRefs.current[`${item.item_id}.${key}`] = el;
                              }}
                              type="text"
                              value={f.value}
                              onFocus={() => setActiveFieldId(`${item.item_id}.${key}`)}
                              onChange={(e) => updateRxField(item.item_id, key, e.target.value, true)}
                              className={`w-full rounded-lg border px-3 py-2 text-[14px] min-h-[42px] ${
                                f.flagged
                                  ? 'bg-warning-soft border-amber-400'
                                  : f.status === 'not_specified'
                                    ? 'bg-bg border-border'
                                    : 'bg-surface border-border'
                              }`}
                            />
                            {key === 'frequency' && (
                              <div className="flex flex-wrap gap-1 mt-1.5">
                                {FREQUENCY_PRESETS.map((preset) => (
                                  <button
                                    key={preset.code}
                                    type="button"
                                    onClick={() => updateRxField(item.item_id, 'frequency', preset.code, true)}
                                    className={`px-2 py-0.5 rounded-full text-[11px] border cursor-pointer ${
                                      f.value === preset.code
                                        ? 'bg-primary-soft text-primary border-cyan-200 font-semibold'
                                        : 'bg-slate-50 text-muted border-border hover:text-text'
                                    }`}
                                  >
                                    {preset.code}
                                  </button>
                                ))}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </Card>
                );
              })}

              <Button variant="secondary" onClick={addManualItem} className="w-full">
                <Plus className="w-4 h-4" /> Add medicine
              </Button>
            </div>
          ) : (
            <Card className="p-4 space-y-3 overflow-x-auto">
              <h3 className="text-[15px] font-semibold text-text">Extracted lab values</h3>
              <table className="w-full text-left text-[13px]">
                <thead>
                  <tr className="border-b border-border text-muted">
                    <th className="py-2 pr-2">Test</th>
                    <th className="py-2 pr-2">Result</th>
                    <th className="py-2 pr-2">Unit</th>
                    <th className="py-2 pr-2">Ref range</th>
                    <th className="py-2">Flag</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {doc.lab_items.map((li) => (
                    <tr key={li.item_id}>
                      <td className="py-2 pr-2">
                        <input
                          ref={(el) => {
                            fieldRefs.current[`${li.item_id}.test_name`] = el;
                          }}
                          type="text"
                          value={li.test_name.value}
                          onFocus={() => setActiveFieldId(`${li.item_id}.test_name`)}
                          onChange={(e) => updateLabField(li.item_id, 'test_name', e.target.value)}
                          className={`w-full rounded border px-2 py-1.5 ${
                            li.test_name.flagged ? 'bg-warning-soft border-amber-400' : 'border-border'
                          }`}
                        />
                      </td>
                      <td className="py-2 pr-2">
                        <input
                          ref={(el) => {
                            fieldRefs.current[`${li.item_id}.value`] = el;
                          }}
                          type="text"
                          value={li.value.value}
                          onFocus={() => setActiveFieldId(`${li.item_id}.value`)}
                          onChange={(e) => updateLabField(li.item_id, 'value', e.target.value)}
                          className={`w-20 rounded border px-2 py-1.5 font-semibold ${
                            li.value.flagged ? 'bg-warning-soft border-amber-400' : 'border-border'
                          }`}
                        />
                      </td>
                      <td className="py-2 pr-2">
                        <input
                          ref={(el) => {
                            fieldRefs.current[`${li.item_id}.unit`] = el;
                          }}
                          type="text"
                          value={li.unit.value}
                          onFocus={() => setActiveFieldId(`${li.item_id}.unit`)}
                          onChange={(e) => updateLabField(li.item_id, 'unit', e.target.value)}
                          className={`w-20 rounded border px-2 py-1.5 ${
                            li.unit.flagged ? 'bg-warning-soft border-amber-400' : 'border-border'
                          }`}
                        />
                      </td>
                      <td className="py-2 pr-2">
                        <input
                          ref={(el) => {
                            fieldRefs.current[`${li.item_id}.ref_range`] = el;
                          }}
                          type="text"
                          value={li.ref_range.value}
                          onFocus={() => setActiveFieldId(`${li.item_id}.ref_range`)}
                          onChange={(e) => updateLabField(li.item_id, 'ref_range', e.target.value)}
                          className={`w-24 rounded border px-2 py-1.5 ${
                            li.ref_range.flagged ? 'bg-warning-soft border-amber-400' : 'border-border'
                          }`}
                        />
                      </td>
                      <td className="py-2">
                        <select
                          value={li.flag}
                          onChange={(e) =>
                            setDoc({
                              ...doc,
                              lab_items: doc.lab_items.map((row) =>
                                row.item_id === li.item_id
                                  ? { ...row, flag: e.target.value as LabFlag }
                                  : row
                              ),
                            })
                          }
                          className="rounded border border-border px-2 py-1.5 bg-surface"
                        >
                          <option value="normal">Normal</option>
                          <option value="high">High</option>
                          <option value="low">Low</option>
                          <option value="critical">Critical</option>
                        </select>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Card>
          )}

          {isHandwritten && (
            <label className="flex items-start gap-2.5 rounded-xl border border-amber-300 bg-warning-soft/60 p-3.5 text-[13px] font-medium text-text cursor-pointer">
              <input
                type="checkbox"
                checked={checkedAll}
                onChange={(e) => setCheckedAll(e.target.checked)}
                className="mt-0.5 h-4 w-4 accent-primary"
              />
              <span>I checked every field against the original</span>
            </label>
          )}
        </div>
      </div>

      {/* Sticky Footer Action Bar */}
      <div className="fixed bottom-16 lg:bottom-0 inset-x-0 lg:left-60 z-30 bg-surface border-t border-border px-4 sm:px-8 py-3 shadow-md">
        <div className="max-w-[1100px] mx-auto flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Button size="sm" variant="ghost" onClick={() => setDiscardOpen(true)} className="text-danger">
              Discard
            </Button>
            <Button size="sm" variant="secondary" onClick={addManualItem}>
              <Plus className="w-4 h-4" /> Add item manually
            </Button>
          </div>
          <Button onClick={handleConfirm} disabled={!requiredValid || saving}>
            <CheckCircle2 className="w-4 h-4" /> {saving ? 'Confirming…' : 'Confirm record'}
          </Button>
        </div>
      </div>

      <ConfirmDialog
        open={discardOpen}
        onClose={() => setDiscardOpen(false)}
        onConfirm={handleDiscard}
        title="Discard this document?"
        description="The uploaded document and extracted draft fields will be removed."
        confirmLabel="Discard"
        danger
      />

      {reminderDefaults && (
        <ReminderEditorModal
          open={true}
          onClose={() => {
            setReminderDefaults(null);
            navigate('/records?tab=timeline');
          }}
          initialDefaults={reminderDefaults}
          title="Set up reminders for these medicines?"
          fromHandwriting={isHandwritten}
          onSaved={() => navigate('/')}
        />
      )}
    </div>
  );
}
