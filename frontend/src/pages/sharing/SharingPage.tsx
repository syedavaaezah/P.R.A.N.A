import { useCallback, useEffect, useState } from 'react';
import { useSearchParams, Link } from 'react-router-dom';
import {
  Share2,
  Plus,
  Copy,
  Download,
  History,
  ExternalLink,
  Ban,
  ShieldCheck,
} from 'lucide-react';
import type { AuditLogItem, ShareLinkItem, TimelineRecord } from '../../api/types';
import { api, ApiError } from '../../api/client';
import { useAuth } from '../../lib/authContext';
import { formatDateTime, formatDate } from '../../lib/format';
import {
  Badge,
  Button,
  Card,
  ConfirmDialog,
  EmptyState,
  Input,
  Modal,
  Select,
  Skeleton,
  StatusBadge,
  Tabs,
} from '../../components/ui';
import { useToast } from '../../components/ui/ToastContext';

export function SharingPage() {
  const { settings } = useAuth();
  const { showToast } = useToast();
  const [searchParams, setSearchParams] = useSearchParams();
  const activeTab = searchParams.get('tab') === 'history' ? 'history' : 'links';

  // Links state
  const [shares, setShares] = useState<ShareLinkItem[]>([]);
  const [loadingLinks, setLoadingLinks] = useState(true);
  const [createOpen, setCreateOpen] = useState(false);
  const [records, setRecords] = useState<TimelineRecord[]>([]);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [expiryHours, setExpiryHours] = useState<24 | 168 | 720>(168);
  const [label, setLabel] = useState('');
  const [creating, setCreating] = useState(false);
  const [createdUrl, setCreatedUrl] = useState<string | null>(null);
  const [revokeTarget, setRevokeTarget] = useState<ShareLinkItem | null>(null);

  // Audit history state
  const [auditItems, setAuditItems] = useState<AuditLogItem[]>([]);
  const [auditTotal, setAuditTotal] = useState(0);
  const [auditPage, setAuditPage] = useState(1);
  const [eventFilter, setEventFilter] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [loadingAudit, setLoadingAudit] = useState(true);

  const loadShares = useCallback(async () => {
    setLoadingLinks(true);
    try {
      const list = await api.listShares();
      setShares(list);
    } finally {
      setLoadingLinks(false);
    }
  }, []);

  const loadAudit = useCallback(async () => {
    setLoadingAudit(true);
    try {
      const res = await api.listAudit({
        event_type: eventFilter || undefined,
        from: fromDate || undefined,
        to: toDate || undefined,
        page: auditPage,
      });
      setAuditItems(res.items);
      setAuditTotal(res.total);
    } finally {
      setLoadingAudit(false);
    }
  }, [eventFilter, fromDate, toDate, auditPage]);

  useEffect(() => {
    loadShares();
  }, [loadShares]);

  useEffect(() => {
    if (activeTab === 'history') loadAudit();
  }, [activeTab, loadAudit]);

  const openCreateModal = async () => {
    setCreateOpen(true);
    setSelectedIds([]);
    setLabel('');
    setExpiryHours(168);
    const res = await api.listRecords();
    setRecords(res.items);
  };

  const handleCreateShare = async () => {
    if (selectedIds.length === 0) return;
    setCreating(true);
    try {
      const res = await api.createShareLink({
        label: label.trim() || 'Doctor consultation',
        record_ids: selectedIds,
        expires_in_hours: expiryHours,
      });
      setCreateOpen(false);
      setCreatedUrl(res.url);
      loadShares();
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : 'Could not create share link.', 'error');
    } finally {
      setCreating(false);
    }
  };

  const handleRevoke = async () => {
    if (!revokeTarget) return;
    await api.revokeShare(revokeTarget.id);
    showToast('Share link revoked immediately.', 'info');
    setRevokeTarget(null);
    loadShares();
  };

  const copyText = async (text: string) => {
    await navigator.clipboard.writeText(text);
    showToast('Link copied to clipboard.');
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-[28px] font-bold tracking-tight text-text">Sharing Links</h1>
          <p className="text-[14px] text-muted">
            Create expiring, revocable doctor links for selected records and review every access event.
          </p>
        </div>
        {activeTab === 'links' ? (
          <Button onClick={openCreateModal}>
            <Plus className="w-4 h-4" /> New share link
          </Button>
        ) : (
          <Button variant="secondary" onClick={() => api.exportAuditCsv()}>
            <Download className="w-4 h-4" /> Export CSV
          </Button>
        )}
      </div>

      <Tabs
        tabs={[
          { id: 'links', label: 'Links', count: shares.filter((s) => s.status === 'active').length },
          { id: 'history', label: 'Access history' },
        ]}
        active={activeTab}
        onChange={(id) => setSearchParams({ tab: id })}
      />

      {activeTab === 'links' ? (
        loadingLinks ? (
          <Skeleton className="h-64" />
        ) : shares.length === 0 ? (
          <EmptyState
            icon={<Share2 className="w-6 h-6" />}
            title="No share links yet"
            description="Select confirmed prescriptions or lab reports to create a temporary link for your doctor."
            action={<Button onClick={openCreateModal}>Create share link</Button>}
          />
        ) : (
          <Card className="overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-[13px]">
                <thead className="bg-slate-50 border-b border-border text-muted">
                  <tr>
                    <th className="py-3 px-4">Label</th>
                    <th className="py-3 px-4">Records</th>
                    <th className="py-3 px-4">Created</th>
                    <th className="py-3 px-4">Expires</th>
                    <th className="py-3 px-4">Views</th>
                    <th className="py-3 px-4">Status</th>
                    <th className="py-3 px-4 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {shares.map((s) => (
                    <tr key={s.id} className="hover:bg-slate-50/70">
                      <td className="py-3 px-4 font-semibold text-text">{s.label}</td>
                      <td className="py-3 px-4">{s.record_count}</td>
                      <td className="py-3 px-4 text-muted">{formatDate(s.created_at, settings.timezone)}</td>
                      <td className="py-3 px-4 text-muted">{formatDateTime(s.expires_at, settings.timezone)}</td>
                      <td className="py-3 px-4">{s.view_count}</td>
                      <td className="py-3 px-4">
                        <StatusBadge status={s.status} />
                      </td>
                      <td className="py-3 px-4 text-right">
                        {s.status === 'active' && (
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => setRevokeTarget(s)}
                            className="text-danger hover:bg-danger-soft"
                          >
                            <Ban className="w-3.5 h-3.5" /> Revoke
                          </Button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        )
      ) : (
        /* Access History (Audit Log) Tab */
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-3">
            <div className="w-56">
              <Select
                aria-label="Filter by event type"
                value={eventFilter}
                onChange={(e) => {
                  setEventFilter(e.target.value);
                  setAuditPage(1);
                }}
              >
                <option value="">All event types</option>
                <option value="emergency_viewed">Emergency QR viewed</option>
                <option value="emergency_scan_alert">Emergency alert sent</option>
                <option value="handwriting_sent">Handwriting sent (consent)</option>
                <option value="share_created">Share link created</option>
                <option value="share_viewed">Doctor link viewed</option>
                <option value="share_revoked">Share link revoked</option>
                <option value="share_denied">Share link denied</option>
                <option value="document_uploaded">Document uploaded</option>
                <option value="record_confirmed">Record confirmed</option>
                <option value="qr_rotated">QR rotated</option>
              </Select>
            </div>
            <input
              type="date"
              value={fromDate}
              onChange={(e) => {
                setFromDate(e.target.value);
                setAuditPage(1);
              }}
              aria-label="From date"
              className="rounded-lg border border-border bg-surface px-3 py-2 text-[13px] min-h-[44px]"
            />
            <input
              type="date"
              value={toDate}
              onChange={(e) => {
                setToDate(e.target.value);
                setAuditPage(1);
              }}
              aria-label="To date"
              className="rounded-lg border border-border bg-surface px-3 py-2 text-[13px] min-h-[44px]"
            />
          </div>

          {loadingAudit ? (
            <Skeleton className="h-64" />
          ) : auditItems.length === 0 ? (
            <EmptyState
              icon={<History className="w-6 h-6" />}
              title="No access events found"
              description="Every login, upload, emergency QR scan, and doctor share view is recorded here."
            />
          ) : (
            <Card className="overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-[13px]">
                  <thead className="bg-slate-50 border-b border-border text-muted">
                    <tr>
                      <th className="py-3 px-4">Time</th>
                      <th className="py-3 px-4">Event</th>
                      <th className="py-3 px-4">Actor</th>
                      <th className="py-3 px-4">Details</th>
                      <th className="py-3 px-4">IP prefix</th>
                      <th className="py-3 px-4">Result</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {auditItems.map((item) => (
                      <tr key={item.id} className="hover:bg-slate-50/70">
                        <td className="py-3 px-4 whitespace-nowrap text-muted">
                          {formatDateTime(item.created_at, settings.timezone)}
                        </td>
                        <td className="py-3 px-4 font-medium text-text capitalize">
                          {item.event_type.replace(/_/g, ' ')}
                        </td>
                        <td className="py-3 px-4">
                          <Badge tone="neutral">{item.actor_label || item.actor_type}</Badge>
                        </td>
                        <td className="py-3 px-4 text-muted">
                          {Object.keys(item.details || {}).length > 0
                            ? Object.entries(item.details)
                                .map(([k, v]) => `${k}: ${v}`)
                                .join(' · ')
                            : '—'}
                        </td>
                        <td className="py-3 px-4 font-mono text-[12px] text-muted">{item.ip_prefix}</td>
                        <td className="py-3 px-4">
                          <StatusBadge status={item.result} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {auditTotal > 25 && (
                <div className="flex items-center justify-between px-4 py-3 border-t border-border text-[13px]">
                  <span className="text-muted">
                    Page {auditPage} of {Math.ceil(auditTotal / 25)}
                  </span>
                  <div className="flex gap-2">
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={auditPage <= 1}
                      onClick={() => setAuditPage((p) => p - 1)}
                    >
                      Previous
                    </Button>
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={auditPage >= Math.ceil(auditTotal / 25)}
                      onClick={() => setAuditPage((p) => p + 1)}
                    >
                      Next
                    </Button>
                  </div>
                </div>
              )}
            </Card>
          )}
        </div>
      )}

      {/* Create Share Link Modal */}
      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="New share link"
        maxWidth="max-w-xl"
      >
        <div className="space-y-4">
          <Input
            label="Label (optional)"
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            placeholder="e.g. Dr. Rao — Cardiology review"
          />

          <Select
            label="Expires after"
            value={expiryHours}
            onChange={(e) => setExpiryHours(Number(e.target.value) as 24 | 168 | 720)}
          >
            <option value={24}>24 hours</option>
            <option value={168}>7 days</option>
            <option value={720}>30 days</option>
          </Select>

          <div className="space-y-2">
            <span className="block text-[13px] font-medium text-text">
              Select confirmed records to share ({selectedIds.length} selected)
            </span>
            {records.length === 0 ? (
              <p className="text-[13px] text-muted">
                You don’t have any confirmed records yet.
              </p>
            ) : (
              <div className="max-h-60 overflow-y-auto rounded-xl border border-border divide-y divide-border">
                {records.map((rec) => {
                  const checked = selectedIds.includes(rec.id);
                  return (
                    <label
                      key={rec.id}
                      className="flex items-start gap-3 p-3 hover:bg-slate-50 cursor-pointer"
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() =>
                          setSelectedIds((prev) =>
                            checked ? prev.filter((x) => x !== rec.id) : [...prev, rec.id]
                          )
                        }
                        className="mt-1 h-4 w-4 accent-primary"
                      />
                      <div className="text-[13px]">
                        <p className="font-semibold text-text">
                          {rec.record_type === 'prescription_item'
                            ? `${rec.fields.drug_name} ${rec.fields.strength}`
                            : rec.fields.report_name}
                        </p>
                        <p className="text-muted">
                          {formatDate(rec.record_date, settings.timezone)} · {rec.clinic_name || 'Record'}
                        </p>
                      </div>
                    </label>
                  );
                })}
              </div>
            )}
          </div>

          <div className="flex justify-end gap-2 pt-2 border-t border-border">
            <Button variant="secondary" onClick={() => setCreateOpen(false)}>
              Cancel
            </Button>
            <Button onClick={handleCreateShare} disabled={selectedIds.length === 0 || creating}>
              {creating ? 'Creating…' : 'Create link'}
            </Button>
          </div>
        </div>
      </Modal>

      {/* Show-once created link dialog */}
      <Modal
        open={Boolean(createdUrl)}
        onClose={() => setCreatedUrl(null)}
        title="Share link created"
      >
        <div className="space-y-4">
          <div className="rounded-xl bg-success-soft border border-green-200 p-3 text-[13px] text-success flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 shrink-0" />
            <span>Copy this link now. This link is shown only once and cannot be recovered later.</span>
          </div>
          <div className="flex items-center gap-2">
            <input
              type="text"
              readOnly
              value={createdUrl || ''}
              className="flex-1 rounded-lg border border-border bg-slate-50 px-3 py-2 text-[13px] font-mono"
            />
            <Button size="sm" onClick={() => createdUrl && copyText(createdUrl)}>
              <Copy className="w-4 h-4" /> Copy
            </Button>
          </div>
          {createdUrl && (
            <div className="flex items-center justify-between pt-2">
              <Link
                to={createdUrl.replace(/^https?:\/\/[^/]+/, '')}
                className="text-[13px] font-medium text-primary hover:underline inline-flex items-center gap-1"
              >
                <ExternalLink className="w-3.5 h-3.5" /> Open doctor preview
              </Link>
              <Button onClick={() => setCreatedUrl(null)}>Done</Button>
            </div>
          )}
        </div>
      </Modal>

      <ConfirmDialog
        open={Boolean(revokeTarget)}
        onClose={() => setRevokeTarget(null)}
        onConfirm={handleRevoke}
        title="Revoke share link?"
        description={`Anyone opening "${revokeTarget?.label}" will immediately see that the link is no longer valid.`}
        confirmLabel="Revoke link"
        danger
      />
    </div>
  );
}
