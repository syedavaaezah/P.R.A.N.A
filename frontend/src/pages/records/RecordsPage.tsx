import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  CloudUpload,
  Camera,
  Search,
  FileText,
  FlaskConical,
  Pill,
  ChevronRight,
  Lock,
  X,
  Trash2,
  ExternalLink,
  AlertTriangle,
  Eye,
  FilePenLine,
} from 'lucide-react';
import type {
  DocumentDetail,
  DocumentListItem,
  DocumentUploadType,
  PrecheckResponse,
  TimelineRecord,
} from '../../api/types';
import { api, ApiError, fetchAuthenticatedBlobUrl } from '../../api/client';
import { useAuth } from '../../lib/authContext';
import { formatDate } from '../../lib/format';
import {
  Badge,
  Button,
  Card,
  ConfirmDialog,
  EmptyState,
  Modal,
  Skeleton,
  StatusBadge,
  Tabs,
} from '../../components/ui';
import { HandwritingConsentDialog } from '../../components/review/HandwritingConsentDialog';
import { useToast } from '../../components/ui/ToastContext';

export function RecordsPage() {
  const { settings } = useAuth();
  const { showToast } = useToast();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const activeTab = searchParams.get('tab') === 'timeline' ? 'timeline' : 'documents';

  // Documents state
  const [docs, setDocs] = useState<DocumentListItem[]>([]);
  const [loadingDocs, setLoadingDocs] = useState(true);
  const [docTypeFilter, setDocTypeFilter] = useState<'all' | 'prescription' | 'lab_report'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [uploadType, setUploadType] = useState<DocumentUploadType>('auto');
  const [uploading, setUploading] = useState(false);
  const [dragging, setDragging] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const cameraInputRef = useRef<HTMLInputElement | null>(null);

  // Quality precheck & Handwriting consent dialogs
  const [pendingFile, setPendingFile] = useState<File | null>(null);
  const [precheck, setPrecheck] = useState<PrecheckResponse | null>(null);
  const [handwritingFile, setHandwritingFile] = useState<File | null>(null);
  const [retryHandwritingDocId, setRetryHandwritingDocId] = useState<string | null>(null);

  // Quick-view drawer for confirmed/failed docs
  const [drawerDoc, setDrawerDoc] = useState<DocumentListItem | null>(null);
  const [drawerDetail, setDrawerDetail] = useState<DocumentDetail | null>(null);
  const [drawerImageUrl, setDrawerImageUrl] = useState<string>('');
  const [deleteTarget, setDeleteTarget] = useState<string | null>(null);
  const [deleteOriginalTarget, setDeleteOriginalTarget] = useState<string | null>(null);

  // Timeline state
  const [records, setRecords] = useState<TimelineRecord[]>([]);
  const [loadingTimeline, setLoadingTimeline] = useState(true);
  const [timelineFilter, setTimelineFilter] = useState<'all' | 'prescription_item' | 'lab_report'>('all');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [timelineSearch, setTimelineSearch] = useState('');
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [originalModalUrl, setOriginalModalUrl] = useState<string | null>(null);

  const loadDocuments = useCallback(async () => {
    setLoadingDocs(true);
    try {
      const list = await api.listDocuments();
      setDocs(list);
    } finally {
      setLoadingDocs(false);
    }
  }, []);

  const loadTimeline = useCallback(async () => {
    setLoadingTimeline(true);
    try {
      const res = await api.listRecords({
        type: timelineFilter,
        from: fromDate || undefined,
        to: toDate || undefined,
        q: timelineSearch || undefined,
      });
      setRecords(res.items);
    } finally {
      setLoadingTimeline(false);
    }
  }, [timelineFilter, fromDate, toDate, timelineSearch]);

  useEffect(() => {
    loadDocuments();
  }, [loadDocuments]);

  useEffect(() => {
    if (activeTab === 'timeline') {
      loadTimeline();
    }
  }, [activeTab, loadTimeline]);

  // Poll processing documents
  useEffect(() => {
    if (!docs.some((d) => d.status === 'processing')) return;
    const timer = window.setInterval(loadDocuments, 3000);
    return () => window.clearInterval(timer);
  }, [docs, loadDocuments]);

  const performUpload = async (
    file: File,
    opts?: { handwritten?: boolean; handwriting_consent?: boolean; manualFallback?: boolean }
  ) => {
    setUploading(true);
    try {
      const created = await api.uploadDocument(file, uploadType, opts);
      showToast('Document uploaded.');
      await loadDocuments();
      if (opts?.manualFallback || created.ocr_method === 'manual') {
        navigate(`/records/${created.id}/review?mode=manual`);
      } else if (created.status === 'needs_review') {
        navigate(`/records/${created.id}/review`);
      }
    } catch (err) {
      if (err instanceof ApiError && err.message === 'quota') {
        showToast(
          'Daily handwriting limit reached. Switching to assisted manual entry.',
          'info'
        );
        const fallback = await api.uploadDocument(file, 'prescription', { manualFallback: true });
        await loadDocuments();
        navigate(`/records/${fallback.id}/review?mode=manual&fallback=1`);
      } else {
        showToast(err instanceof ApiError ? err.message : 'Upload failed.', 'error');
      }
    } finally {
      setUploading(false);
    }
  };

  const proceedAfterPrecheck = async (file: File) => {
    if (uploadType === 'handwritten') {
      setHandwritingFile(file);
      return;
    }
    await performUpload(file);
  };

  const handleSelectedFile = async (file: File | undefined) => {
    if (!file) return;
    if (file.size > 10 * 1024 * 1024) {
      showToast('File exceeds the 10 MB limit.', 'error');
      return;
    }
    try {
      const check = await api.precheckDocument(file);
      if (!check.ok && check.issues.length > 0) {
        setPendingFile(file);
        setPrecheck(check);
        return;
      }
    } catch {
      // Proceed if precheck endpoint unavailable
    }
    await proceedAfterPrecheck(file);
  };

  const openDocument = async (doc: DocumentListItem) => {
    if (doc.status === 'needs_review') {
      navigate(`/records/${doc.id}/review`);
      return;
    }
    setDrawerDoc(doc);
    setDrawerDetail(null);
    setDrawerImageUrl('');
    try {
      const detail = await api.getDocument(doc.id);
      setDrawerDetail(detail);
      if (doc.original_retained) {
        const url = await fetchAuthenticatedBlobUrl(`/documents/${doc.id}/file`);
        setDrawerImageUrl(url);
      }
    } catch {
      showToast('Could not load document details.', 'error');
    }
  };

  const handleDeleteDoc = async () => {
    if (!deleteTarget) return;
    await api.deleteDocument(deleteTarget);
    showToast('Document and linked records deleted.', 'info');
    if (drawerDoc?.id === deleteTarget) setDrawerDoc(null);
    setDeleteTarget(null);
    loadDocuments();
    loadTimeline();
  };

  const handleDeleteOriginal = async () => {
    if (!deleteOriginalTarget) return;
    await api.deleteDocumentOriginal(deleteOriginalTarget);
    showToast('Original encrypted file removed. Confirmed records are kept.', 'info');
    setDeleteOriginalTarget(null);
    setDrawerImageUrl('');
    loadDocuments();
    loadTimeline();
  };

  const openOriginalFromTimeline = async (docId: string) => {
    try {
      const url = await fetchAuthenticatedBlobUrl(`/documents/${docId}/file`);
      setOriginalModalUrl(url);
    } catch {
      showToast('Original file could not be loaded.', 'error');
    }
  };

  const filteredDocs = docs.filter((d) => {
    if (docTypeFilter !== 'all' && d.doc_type !== docTypeFilter) return false;
    if (searchQuery) {
      const hay = `${d.summary_title || ''} ${d.filename}`.toLowerCase();
      if (!hay.includes(searchQuery.toLowerCase())) return false;
    }
    return true;
  });

  const rxCount = docs.filter((d) => d.doc_type === 'prescription').length;
  const labCount = docs.filter((d) => d.doc_type === 'lab_report').length;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-[28px] font-bold tracking-tight text-text">Upload Records</h1>
          <p className="text-[14px] text-muted">
            Add printed or handwritten prescriptions and lab reports to build your verified timeline.
          </p>
        </div>
        <span className="inline-flex items-center gap-1.5 rounded-full bg-success-soft text-success border border-green-200 px-3 py-1.5 text-[12px] font-medium">
          <Lock className="w-3.5 h-3.5" /> Encrypted at rest · Local printed OCR
        </span>
      </div>

      <Tabs
        tabs={[
          { id: 'documents', label: 'Documents', count: docs.length },
          { id: 'timeline', label: 'Timeline' },
        ]}
        active={activeTab}
        onChange={(id) => setSearchParams({ tab: id })}
      />

      {activeTab === 'documents' ? (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Left column: Upload dropzone + list */}
          <div className={`${drawerDoc ? 'lg:col-span-7' : 'lg:col-span-12'} space-y-4`}>
            <Card
              className={`border-2 border-dashed transition-colors ${
                dragging ? 'border-primary bg-primary-soft/50' : 'border-slate-300'
              } ${docs.length === 0 ? 'p-8' : 'p-5'}`}
            >
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragging(true);
                }}
                onDragLeave={() => setDragging(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setDragging(false);
                  handleSelectedFile(e.dataTransfer.files[0]);
                }}
                className="flex flex-col items-center text-center gap-3"
              >
                <div className="w-11 h-11 rounded-full bg-primary-soft text-primary flex items-center justify-center">
                  <CloudUpload className="w-5 h-5" />
                </div>
                <div>
                  <p className="text-[15px] font-medium text-text">
                    Drag and drop a prescription or lab report, or{' '}
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="text-primary font-semibold hover:underline cursor-pointer"
                    >
                      browse
                    </button>
                  </p>
                  <p className="text-[12px] text-muted mt-0.5">
                    Supports JPG, PNG, PDF (max 10 MB, up to 10 pages · English text)
                  </p>
                </div>

                {/* Type selector (Auto-detect / Prescription / Lab report / Handwritten) */}
                <div className="flex flex-wrap items-center justify-center gap-4 text-[13px] pt-1">
                  {(
                    [
                      { id: 'auto', label: 'Auto-detect' },
                      { id: 'prescription', label: 'Prescription' },
                      { id: 'lab_report', label: 'Lab report' },
                      { id: 'handwritten', label: 'Handwritten' },
                    ] as const
                  ).map((t) => (
                    <label key={t.id} className="inline-flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="radio"
                        name="docType"
                        value={t.id}
                        checked={uploadType === t.id}
                        onChange={() => setUploadType(t.id)}
                        className="accent-primary"
                      />
                      <span>{t.label}</span>
                    </label>
                  ))}
                </div>

                <div className="flex flex-wrap gap-2">
                  <Button
                    size="sm"
                    onClick={() => fileInputRef.current?.click()}
                    disabled={uploading}
                  >
                    <CloudUpload className="w-4 h-4" /> {uploading ? 'Uploading…' : 'Choose file'}
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => cameraInputRef.current?.click()}
                    disabled={uploading}
                  >
                    <Camera className="w-4 h-4" /> Upload from camera
                  </Button>
                </div>

                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/jpeg,image/png,application/pdf,.svg"
                  className="hidden"
                  onChange={(e) => {
                    handleSelectedFile(e.target.files?.[0]);
                    e.target.value = '';
                  }}
                />
                <input
                  ref={cameraInputRef}
                  type="file"
                  accept="image/*"
                  capture="environment"
                  className="hidden"
                  onChange={(e) => {
                    handleSelectedFile(e.target.files?.[0]);
                    e.target.value = '';
                  }}
                />
              </div>
            </Card>

            {/* Filters + search */}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                {[
                  { id: 'all', label: `All Documents (${docs.length})` },
                  { id: 'prescription', label: `Prescriptions (${rxCount})` },
                  { id: 'lab_report', label: `Lab Reports (${labCount})` },
                ].map((chip) => (
                  <button
                    key={chip.id}
                    type="button"
                    onClick={() => setDocTypeFilter(chip.id as typeof docTypeFilter)}
                    className={`px-3.5 py-1.5 rounded-full text-[13px] font-medium border cursor-pointer transition-colors ${
                      docTypeFilter === chip.id
                        ? 'bg-primary text-white border-primary'
                        : 'bg-surface text-muted border-border hover:text-text'
                    }`}
                  >
                    {chip.label}
                  </button>
                ))}
              </div>
              <div className="relative w-full sm:w-64">
                <Search className="w-4 h-4 text-muted absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search documents…"
                  className="w-full rounded-lg border border-border bg-surface pl-9 pr-3 py-2 text-[13px] min-h-[40px]"
                />
              </div>
            </div>

            {loadingDocs ? (
              <div className="space-y-3">
                <Skeleton className="h-20" />
                <Skeleton className="h-20" />
              </div>
            ) : filteredDocs.length === 0 ? (
              <EmptyState
                icon={<FileText className="w-6 h-6" />}
                title="No documents found"
                description="Upload a prescription or lab report above to extract your medical records."
              />
            ) : (
              <div className="space-y-2.5">
                {filteredDocs.map((doc) => {
                  const selected = drawerDoc?.id === doc.id;
                  return (
                    <Card
                      key={doc.id}
                      className={`p-4 transition-colors ${
                        selected ? 'border-primary bg-primary-soft/30' : 'hover:border-slate-300'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => openDocument(doc)}
                        className="w-full flex items-center justify-between gap-3 text-left cursor-pointer"
                      >
                        <div className="flex items-center gap-3.5 min-w-0">
                          <div className="w-11 h-11 rounded-lg bg-slate-100 border border-border flex items-center justify-center shrink-0 text-primary">
                            {doc.doc_type === 'lab_report' ? (
                              <FlaskConical className="w-5 h-5" />
                            ) : (
                              <Pill className="w-5 h-5" />
                            )}
                          </div>
                          <div className="min-w-0">
                            <p className="text-[15px] font-semibold text-text truncate">
                              {doc.summary_title || doc.filename}
                            </p>
                            <div className="flex flex-wrap items-center gap-2 mt-1 text-[12px] text-muted">
                              <span>Uploaded {formatDate(doc.uploaded_at, settings.timezone)}</span>
                              <StatusBadge status={doc.status} />
                              {doc.is_handwritten && (
                                <Badge tone="primary">Handwritten</Badge>
                              )}
                              {doc.status === 'needs_review' && doc.flagged_count > 0 && (
                                <Badge tone="warning">{doc.flagged_count} flagged</Badge>
                              )}
                            </div>
                          </div>
                        </div>
                        <ChevronRight className="w-5 h-5 text-muted shrink-0" />
                      </button>
                    </Card>
                  );
                })}
              </div>
            )}
          </div>

          {/* Right Quick-view Drawer */}
          {drawerDoc && (
            <Card className="lg:col-span-5 p-5 space-y-4 sticky top-6">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="flex items-center gap-2">
                    <p className="text-[12px] font-semibold uppercase tracking-wide text-primary">
                      {drawerDoc.doc_type === 'lab_report' ? 'Lab Report' : 'Prescription'}
                    </p>
                    {drawerDoc.is_handwritten && <Badge tone="primary">Handwritten</Badge>}
                  </div>
                  <h2 className="text-[17px] font-semibold text-text mt-0.5">
                    {drawerDoc.summary_title || drawerDoc.filename}
                  </h2>
                </div>
                <button
                  type="button"
                  onClick={() => setDrawerDoc(null)}
                  aria-label="Close quick view"
                  className="p-1.5 rounded-lg text-muted hover:text-text hover:bg-slate-100 cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              {drawerDoc.status === 'failed' && (
                <div className="rounded-xl bg-danger-soft border border-red-200 p-3.5 space-y-2.5 text-[13px]">
                  <p className="font-semibold text-danger">
                    We couldn’t read this document.
                  </p>
                  <p className="text-text">
                    {drawerDoc.failure_reason || 'Try reading as handwriting or enter the fields manually beside the photo.'}
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      size="sm"
                      onClick={() => setRetryHandwritingDocId(drawerDoc.id)}
                    >
                      Try as handwritten
                    </Button>
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={async () => {
                        await api.manualDocument(drawerDoc.id);
                        navigate(`/records/${drawerDoc.id}/review?mode=manual`);
                      }}
                    >
                      <FilePenLine className="w-3.5 h-3.5" /> Enter manually
                    </Button>
                  </div>
                </div>
              )}

              {drawerDoc.original_retained && drawerImageUrl ? (
                <div className="rounded-lg border border-border bg-slate-50 p-2 max-h-64 overflow-auto">
                  <img
                    src={drawerImageUrl}
                    alt={drawerDoc.filename}
                    className="w-full h-auto rounded"
                  />
                </div>
              ) : (
                <div className="rounded-lg border border-dashed border-border p-4 text-center text-[13px] text-muted">
                  {drawerDoc.original_retained
                    ? 'Loading encrypted preview…'
                    : 'Original file was deleted by you. Confirmed fields are preserved.'}
                </div>
              )}

              {drawerDetail && (
                <div className="space-y-2.5">
                  {drawerDetail.items.map((item, idx) => (
                    <div key={item.item_id} className="rounded-lg border border-border p-3 bg-slate-50/70">
                      <p className="text-[14px] font-semibold text-text">
                        {idx + 1}. {item.fields.drug_name.value}{' '}
                        <span className="text-primary">{item.fields.strength.value}</span>
                      </p>
                      <p className="text-[12px] text-muted mt-1">
                        {item.fields.frequency.value} · {item.fields.duration.value} ·{' '}
                        {item.fields.timing.value}
                      </p>
                    </div>
                  ))}
                  {drawerDetail.lab_items.map((li) => (
                    <div key={li.item_id} className="flex items-center justify-between text-[13px] py-1.5 border-b border-border last:border-0">
                      <span className="font-medium text-text">{li.test_name.value}</span>
                      <span className="font-semibold">
                        {li.value.value} {li.unit.value}
                      </span>
                    </div>
                  ))}
                </div>
              )}

              <div className="flex flex-wrap gap-2 pt-2 border-t border-border">
                <Button
                  size="sm"
                  onClick={() => navigate(`/records/${drawerDoc.id}/review`)}
                  className="flex-1"
                >
                  <ExternalLink className="w-4 h-4" /> Open
                </Button>
                {drawerDoc.original_retained && (
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => setDeleteOriginalTarget(drawerDoc.id)}
                  >
                    Delete original
                  </Button>
                )}
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => setDeleteTarget(drawerDoc.id)}
                  aria-label="Delete document and records"
                  className="text-danger hover:bg-danger-soft"
                >
                  <Trash2 className="w-4 h-4" />
                </Button>
              </div>
            </Card>
          )}
        </div>
      ) : (
        /* Timeline Tab */
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              {[
                { id: 'all', label: 'All' },
                { id: 'prescription_item', label: 'Prescriptions' },
                { id: 'lab_report', label: 'Lab Reports' },
              ].map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setTimelineFilter(f.id as typeof timelineFilter)}
                  className={`px-3.5 py-1.5 rounded-full text-[13px] font-medium border cursor-pointer ${
                    timelineFilter === f.id
                      ? 'bg-primary text-white border-primary'
                      : 'bg-surface text-muted border-border hover:text-text'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="date"
                value={fromDate}
                onChange={(e) => setFromDate(e.target.value)}
                aria-label="From date"
                className="rounded-lg border border-border bg-surface px-2.5 py-1.5 text-[13px] min-h-[38px]"
              />
              <span className="text-muted text-[12px]">to</span>
              <input
                type="date"
                value={toDate}
                onChange={(e) => setToDate(e.target.value)}
                aria-label="To date"
                className="rounded-lg border border-border bg-surface px-2.5 py-1.5 text-[13px] min-h-[38px]"
              />
              <input
                type="search"
                value={timelineSearch}
                onChange={(e) => setTimelineSearch(e.target.value)}
                placeholder="Filter doctor, medicine…"
                className="rounded-lg border border-border bg-surface px-3 py-1.5 text-[13px] min-h-[38px]"
              />
            </div>
          </div>

          {loadingTimeline ? (
            <div className="space-y-3">
              <Skeleton className="h-24" />
              <Skeleton className="h-24" />
            </div>
          ) : records.length === 0 ? (
            <EmptyState
              icon={<FileText className="w-6 h-6" />}
              title="No confirmed records yet"
              description="Only records you review and confirm appear on your medical timeline."
              action={
                <Button onClick={() => setSearchParams({ tab: 'documents' })}>
                  Go to Documents
                </Button>
              }
            />
          ) : (
            <div className="relative pl-6 space-y-4 before:absolute before:left-2.5 before:top-2 before:bottom-2 before:w-0.5 before:bg-border">
              {records.map((rec) => {
                const isExpanded = expandedId === rec.id;
                return (
                  <div key={rec.id} className="relative">
                    <span
                      className={`absolute -left-[22px] top-5 w-3.5 h-3.5 rounded-full border-2 border-surface ${
                        rec.record_type === 'lab_report' ? 'bg-primary' : 'bg-success'
                      }`}
                    />
                    <Card className="p-4 space-y-3">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div>
                          <div className="flex items-center gap-2 text-[12px] text-muted">
                            <span className="font-semibold text-text">
                              {formatDate(rec.record_date, settings.timezone)}
                            </span>
                            <span>·</span>
                            <span>{rec.clinic_name || 'Verified record'}</span>
                            {rec.doctor_name && <span>· {rec.doctor_name}</span>}
                          </div>
                          <h3 className="text-[16px] font-semibold text-text mt-1">
                            {rec.record_type === 'prescription_item'
                              ? `${rec.fields.drug_name || ''} ${rec.fields.strength || ''}`
                              : rec.fields.report_name || 'Lab Report'}
                          </h3>
                        </div>
                        <div className="flex items-center gap-2">
                          {rec.is_handwritten && <Badge tone="primary">Handwritten</Badge>}
                          <Badge tone={rec.record_type === 'lab_report' ? 'primary' : 'success'}>
                            {rec.record_type === 'lab_report' ? 'Lab report' : 'Prescription'}
                          </Badge>
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => setExpandedId(isExpanded ? null : rec.id)}
                          >
                            {isExpanded ? 'Hide' : 'Details'}
                          </Button>
                        </div>
                      </div>

                      {rec.record_type === 'prescription_item' && (
                        <div className="flex flex-wrap gap-2 text-[12px]">
                          {rec.fields.frequency_code && (
                            <Badge tone="neutral">{rec.fields.frequency_code}</Badge>
                          )}
                          {rec.fields.duration_text && (
                            <Badge tone="neutral">{rec.fields.duration_text}</Badge>
                          )}
                          {rec.fields.timing && <Badge tone="neutral">{rec.fields.timing}</Badge>}
                        </div>
                      )}

                      {rec.record_type === 'lab_report' && rec.lab_values && (
                        <div className="flex flex-wrap gap-2">
                          {(isExpanded ? rec.lab_values : rec.lab_values.slice(0, 3)).map((lv) => (
                            <span
                              key={lv.test_name}
                              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[12px] ${
                                lv.flag === 'normal'
                                  ? 'bg-success-soft/60 border-green-200 text-text'
                                  : 'bg-warning-soft border-amber-200 text-text'
                              }`}
                            >
                              <strong>{lv.test_name}:</strong> {lv.value_text} {lv.unit}
                            </span>
                          ))}
                        </div>
                      )}

                      {isExpanded && (
                        <div className="pt-2 border-t border-border flex flex-wrap items-center justify-between gap-2 text-[12px] text-muted">
                          <span>
                            Confirmed {formatDate(rec.confirmed_at || rec.record_date, settings.timezone)}
                          </span>
                          <div className="flex gap-2">
                            {rec.original_retained && rec.document_id && (
                              <Button
                                size="sm"
                                variant="secondary"
                                onClick={() => openOriginalFromTimeline(rec.document_id!)}
                              >
                                <Eye className="w-3.5 h-3.5" /> View original
                              </Button>
                            )}
                            {rec.document_id && (
                              <Button
                                size="sm"
                                variant="ghost"
                                onClick={() => navigate(`/records/${rec.document_id}/review`)}
                              >
                                Edit
                              </Button>
                            )}
                          </div>
                        </div>
                      )}
                    </Card>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Quality Precheck Dialog */}
      <Modal
        open={Boolean(pendingFile && precheck)}
        onClose={() => {
          setPendingFile(null);
          setPrecheck(null);
        }}
        title="This photo may be hard to read"
      >
        <div className="space-y-4">
          <div className="rounded-xl bg-warning-soft border border-amber-200 p-3.5 space-y-2">
            <div className="flex items-center gap-2 text-[14px] font-semibold text-warning">
              <AlertTriangle className="w-4 h-4" /> Detected issues
            </div>
            <ul className="list-disc pl-5 text-[13px] text-text space-y-1">
              {precheck?.issues.map((iss) => (
                <li key={iss.code}>{iss.message}</li>
              ))}
            </ul>
          </div>
          {precheck?.tips && precheck.tips.length > 0 && (
            <div className="text-[13px] text-muted space-y-1">
              <p className="font-medium text-text">Tips for a clearer scan:</p>
              <ul className="list-disc pl-5 space-y-0.5">
                {precheck.tips.map((tip) => (
                  <li key={tip}>{tip}</li>
                ))}
              </ul>
            </div>
          )}
          <div className="flex flex-wrap justify-end gap-2 pt-2">
            <Button
              variant="secondary"
              onClick={() => {
                setPendingFile(null);
                setPrecheck(null);
                cameraInputRef.current?.click();
              }}
            >
              Retake
            </Button>
            <Button
              variant="secondary"
              onClick={() => {
                setPendingFile(null);
                setPrecheck(null);
                fileInputRef.current?.click();
              }}
            >
              Choose another
            </Button>
            <Button
              onClick={() => {
                const fileToUpload = pendingFile;
                setPendingFile(null);
                setPrecheck(null);
                if (fileToUpload) proceedAfterPrecheck(fileToUpload);
              }}
            >
              Use anyway
            </Button>
          </div>
        </div>
      </Modal>

      {/* Handwriting Consent Dialog (for upload or retry) */}
      <HandwritingConsentDialog
        open={Boolean(handwritingFile || retryHandwritingDocId)}
        busy={uploading}
        onClose={() => {
          setHandwritingFile(null);
          setRetryHandwritingDocId(null);
        }}
        onSendAndRead={async () => {
          if (handwritingFile) {
            const f = handwritingFile;
            setHandwritingFile(null);
            await performUpload(f, { handwritten: true, handwriting_consent: true });
          } else if (retryHandwritingDocId) {
            const docId = retryHandwritingDocId;
            setRetryHandwritingDocId(null);
            await api.retryDocument(docId, { handwritten: true, handwriting_consent: true });
            navigate(`/records/${docId}/review`);
          }
        }}
        onEnterManually={async () => {
          if (handwritingFile) {
            const f = handwritingFile;
            setHandwritingFile(null);
            await performUpload(f, { handwritten: true, manualFallback: true });
          } else if (retryHandwritingDocId) {
            const docId = retryHandwritingDocId;
            setRetryHandwritingDocId(null);
            await api.manualDocument(docId);
            navigate(`/records/${docId}/review?mode=manual`);
          }
        }}
      />

      {/* Original image modal from Timeline */}
      <Modal
        open={Boolean(originalModalUrl)}
        onClose={() => setOriginalModalUrl(null)}
        title="Original uploaded document"
        maxWidth="max-w-2xl"
      >
        {originalModalUrl && (
          <img src={originalModalUrl} alt="Original medical document" className="w-full h-auto rounded-lg" />
        )}
      </Modal>

      <ConfirmDialog
        open={Boolean(deleteOriginalTarget)}
        onClose={() => setDeleteOriginalTarget(null)}
        onConfirm={handleDeleteOriginal}
        title="Delete original file?"
        description="The encrypted original image/PDF will be permanently removed. Your confirmed records and lab values stay on your timeline."
        confirmLabel="Delete original"
        danger
      />

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        onConfirm={handleDeleteDoc}
        title="Delete document and records?"
        description="This removes the original document, extracted records, lab values, and linked medication reminder plans."
        confirmLabel="Delete all"
        danger
      />
    </div>
  );
}
