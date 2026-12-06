import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  CheckCircle2,
  Eye,
  Plus,
  RefreshCw,
  Send,
  ShieldAlert,
  Trash2,
  X,
  Check,
  Copy,
  Phone,
  Printer,
} from 'lucide-react';
import type {
  EmergencyContact,
  EmergencyProfile,
  EmergencyQrInfo,
  EmergencySuggestion,
  GuidanceConditionMeta,
  PublicEmergencyPayload,
} from '../../api/types';
import { api, ApiError } from '../../api/client';
import { useAuth } from '../../lib/authContext';
import {
  Badge,
  Button,
  Card,
  ChipInput,
  ConfirmDialog,
  Input,
  Modal,
  Select,
  Skeleton,
  Tabs,
} from '../../components/ui';
import { QRCard } from '../../components/emergency/QRCard';
import { PrintCardModal } from '../../components/emergency/PrintCardModal';
import { useToast } from '../../components/ui/ToastContext';

const BLOOD_GROUPS = ['unknown', 'A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'];

export function EmergencyPage() {
  const { user, refreshUser } = useAuth();
  const { showToast } = useToast();
  const [searchParams, setSearchParams] = useSearchParams();
  const activeTab =
    searchParams.get('tab') === 'contacts'
      ? 'contacts'
      : searchParams.get('tab') === 'qr'
      ? 'qr'
      : 'profile';

  const [loading, setLoading] = useState(true);
  const [profile, setProfile] = useState<EmergencyProfile | null>(null);
  const [guidanceMeta, setGuidanceMeta] = useState<GuidanceConditionMeta[]>([]);
  const [contacts, setContacts] = useState<EmergencyContact[]>([]);
  const [qr, setQr] = useState<EmergencyQrInfo | null>(null);
  const [suggestions, setSuggestions] = useState<EmergencySuggestion[]>([]);
  const [loadError, setLoadError] = useState(false);
  const [qrError, setQrError] = useState(false);

  // Local form controls
  const [condDraft, setCondDraft] = useState('');
  const [medNameDraft, setMedNameDraft] = useState('');
  const [medDoseDraft, setMedDoseDraft] = useState('');
  const [savingProfile, setSavingProfile] = useState(false);

  // Contact form
  const [editingContact, setEditingContact] = useState<Partial<EmergencyContact> | null>(null);
  const [savingContact, setSavingContact] = useState(false);

  // Preview + Rotate + Print Card dialogs
  const [previewPayload, setPreviewPayload] = useState<PublicEmergencyPayload | null>(null);
  const [rotateOpen, setRotateOpen] = useState(false);
  const [rotating, setRotating] = useState(false);
  const [printCardOpen, setPrintCardOpen] = useState(false);
  const [copiedUrl, setCopiedUrl] = useState(false);

  const loadAll = useCallback(async () => {
    setLoading(true);
    const [profileResult, guidanceResult, contactsResult, qrResult, suggestionsResult] =
      await Promise.allSettled([
        api.getEmergencyProfile(),
        api.listGuidanceConditions(),
        api.listEmergencyContacts(),
        api.getEmergencyQr(),
        api.listEmergencySuggestions(),
      ]);

    const failures: string[] = [];
    if (profileResult.status === 'fulfilled') setProfile(profileResult.value);
    else failures.push('profile');
    if (guidanceResult.status === 'fulfilled') setGuidanceMeta(guidanceResult.value);
    else failures.push('guidance');
    if (contactsResult.status === 'fulfilled') setContacts(contactsResult.value);
    else failures.push('contacts');
    if (qrResult.status === 'fulfilled') {
      setQr(qrResult.value);
      setQrError(false);
    } else {
      setQr(null);
      setQrError(true);
      failures.push('QR');
    }
    if (suggestionsResult.status === 'fulfilled') setSuggestions(suggestionsResult.value);
    else failures.push('suggestions');

    setLoadError(failures.length > 0);
    setLoading(false);
  }, []);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const handleSaveProfile = async () => {
    if (!profile) return;
    setSavingProfile(true);
    try {
      const updated = await api.updateEmergencyProfile(profile);
      setProfile(updated);
      showToast('Emergency profile saved.');
      refreshUser().catch(() => {});
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : 'Could not save profile.', 'error');
    } finally {
      setSavingProfile(false);
    }
  };

  const addCondition = (label: string, guidanceKey: string | null = null) => {
    if (!profile) return;
    const trimmed = label.trim().slice(0, 60);
    if (!trimmed || profile.conditions.length >= 20) return;
    if (profile.conditions.some((c) => c.label.toLowerCase() === trimmed.toLowerCase())) return;
    const matched = guidanceKey
      ? guidanceMeta.find((g) => g.key === guidanceKey)
      : guidanceMeta.find((g) => g.display_name.toLowerCase() === trimmed.toLowerCase());

    const nextConditions = [
      ...profile.conditions,
      { label: matched ? matched.display_name : trimmed, guidance_key: matched ? matched.key : null },
    ];
    const nextHeadline =
      profile.headline_condition_key || (matched ? matched.key : null);
    setProfile({
      ...profile,
      conditions: nextConditions,
      headline_condition_key: nextHeadline,
    });
    setCondDraft('');
  };

  const removeCondition = (label: string) => {
    if (!profile) return;
    const next = profile.conditions.filter((c) => c.label !== label);
    const validHeadline = next.some((c) => c.guidance_key === profile.headline_condition_key)
      ? profile.headline_condition_key
      : next.find((c) => c.guidance_key)?.guidance_key || null;
    setProfile({ ...profile, conditions: next, headline_condition_key: validHeadline });
  };

  const addMedication = () => {
    if (!profile || !medNameDraft.trim() || profile.critical_medications.length >= 8) return;
    setProfile({
      ...profile,
      critical_medications: [
        ...profile.critical_medications,
        { name: medNameDraft.trim(), dose: medDoseDraft.trim() },
      ],
    });
    setMedNameDraft('');
    setMedDoseDraft('');
  };

  const handleSaveContact = async () => {
    if (!editingContact?.name || !editingContact?.relation || !editingContact?.email) return;
    setSavingContact(true);
    try {
      const payload = {
        name: editingContact.name.trim(),
        relation: editingContact.relation.trim(),
        email: editingContact.email.trim(),
        phone: editingContact.phone?.trim() || null,
        telegram_chat_id: editingContact.telegram_chat_id?.trim() || null,
      };
      if (editingContact.id) {
        await api.updateEmergencyContact(editingContact.id, payload);
      } else {
        await api.createEmergencyContact(payload);
      }
      setEditingContact(null);
      showToast('Emergency contact saved.');
      loadAll();
      refreshUser().catch(() => {});
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : 'Could not save contact.', 'error');
    } finally {
      setSavingContact(false);
    }
  };

  const handleDeleteContact = async (id: string) => {
    await api.deleteEmergencyContact(id);
    showToast('Contact removed.', 'info');
    loadAll();
  };

  const handleGenerateQr = async () => {
    const created = await api.createEmergencyQr();
    setQr(created);
    showToast('Emergency QR generated.');
    refreshUser().catch(() => {});
  };

  const handleRotateQr = async () => {
    setRotating(true);
    try {
      const rotated = await api.rotateEmergencyQr();
      setQr(rotated);
      setRotateOpen(false);
      showToast('QR rotated. The previous QR is now inactive.', 'info');
    } finally {
      setRotating(false);
    }
  };

  const handlePreview = async () => {
    const p = await api.previewEmergencyPublic();
    setPreviewPayload(p);
  };

  const handleSuggestion = async (id: string, approve: boolean) => {
    if (approve) {
      await api.approveEmergencySuggestion(id);
      showToast('Updated emergency profile.');
    } else {
      await api.dismissEmergencySuggestion(id);
      showToast('Suggestion dismissed.', 'info');
    }
    loadAll();
  };

  if (loading) {
    return (
      <div className="space-y-6">
        <Skeleton className="h-12 w-64" />
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <Skeleton className="lg:col-span-8 h-96" />
          <Skeleton className="lg:col-span-4 h-96" />
        </div>
      </div>
    );
  }

  if (!profile) {
    return (
      <div role="alert" className="rounded-xl border border-danger/30 bg-danger-soft p-5 text-[14px] text-text">
        <p>Emergency profile could not be loaded.</p>
        <Button className="mt-3" variant="secondary" onClick={loadAll}>
          Retry
        </Button>
      </div>
    );
  }

  const guidedConditions = profile.conditions.filter((c) => c.guidance_key);

  return (
    <div className="space-y-6">
      {loadError && (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-300 bg-warning-soft/40 p-4 text-[14px] text-text">
          <span>Some Emergency information could not be loaded. Your available sections remain accessible.</span>
          <Button size="sm" variant="secondary" onClick={loadAll}>
            Retry
          </Button>
        </div>
      )}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-[28px] font-bold tracking-tight text-text">Emergency QR</h1>
          <p className="text-[14px] text-muted">
            Configure the minimal responder card, family scan alerts, and your printable QR.
          </p>
        </div>
        <Button variant="secondary" onClick={handlePreview}>
          <Eye className="w-4 h-4" /> Preview what responders see
        </Button>
      </div>

      <Tabs
        tabs={[
          { id: 'profile', label: 'Profile' },
          { id: 'contacts', label: 'Contacts & alerts', count: contacts.length },
          { id: 'qr', label: 'QR' },
        ]}
        active={activeTab}
        onChange={(id) => setSearchParams({ tab: id })}
      />

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div className="lg:col-span-8 space-y-5">
          {activeTab === 'profile' && (
            <>
              {suggestions.length > 0 && (
                <Card className="p-4 border-amber-200 bg-warning-soft/40 space-y-2.5">
                  <p className="text-[14px] font-semibold text-text">Suggested updates from your records</p>
                  {suggestions.map((sug) => (
                    <div
                      key={sug.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-surface border border-border p-3 text-[13px]"
                    >
                      <span>{sug.reason}</span>
                      <div className="flex gap-1.5">
                        <Button size="sm" onClick={() => handleSuggestion(sug.id, true)}>
                          <Check className="w-3.5 h-3.5" /> Add
                        </Button>
                        <Button size="sm" variant="ghost" onClick={() => handleSuggestion(sug.id, false)}>
                          Dismiss
                        </Button>
                      </div>
                    </div>
                  ))}
                </Card>
              )}

              <Card className="p-5 space-y-5">
                <div className="max-w-xs">
                  <Select
                    label="Blood group"
                    value={profile.blood_group}
                    onChange={(e) => setProfile({ ...profile, blood_group: e.target.value })}
                  >
                    <option value="">Select blood group</option>
                    {BLOOD_GROUPS.map((bg) => (
                      <option key={bg} value={bg}>
                        {bg}
                      </option>
                    ))}
                  </Select>
                </div>

                <ChipInput
                  label="Allergies (up to 20)"
                  values={profile.allergies}
                  onChange={(allergies) => setProfile({ ...profile, allergies })}
                  placeholder="Type allergy (e.g. Penicillin) and press Enter"
                />

                {/* Conditions with Guidance availability */}
                <div className="space-y-2">
                  <span className="block text-[13px] font-medium text-text">
                    Conditions (recognised conditions include first-aid guidance)
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    {profile.conditions.map((c) => (
                      <span
                        key={c.label}
                        className="inline-flex items-center gap-1.5 rounded-full bg-primary-soft text-primary border border-cyan-200 px-3 py-1 text-[13px] font-medium"
                      >
                        {c.guidance_key && (
                          <CheckCircle2 className="w-3.5 h-3.5 text-success" aria-label="Guidance available" />
                        )}
                        <span>{c.label}</span>
                        {c.guidance_key && (
                          <span className="text-[11px] text-success font-semibold">Guidance</span>
                        )}
                        <button
                          type="button"
                          onClick={() => removeCondition(c.label)}
                          aria-label={`Remove ${c.label}`}
                          className="hover:text-primary-dark cursor-pointer"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </span>
                    ))}
                  </div>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={condDraft}
                      onChange={(e) => setCondDraft(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          addCondition(condDraft);
                        }
                      }}
                      placeholder="Search guided condition or type custom condition…"
                      className="flex-1 rounded-lg border border-border px-3 py-2 text-[14px] min-h-[42px]"
                    />
                    <Button size="sm" variant="secondary" onClick={() => addCondition(condDraft)}>
                      Add
                    </Button>
                  </div>
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {guidanceMeta
                      .filter(
                        (g) =>
                          !profile.conditions.some((c) => c.guidance_key === g.key) &&
                          (!condDraft.trim() ||
                            g.display_name.toLowerCase().includes(condDraft.toLowerCase()))
                      )
                      .slice(0, 5)
                      .map((g) => (
                        <button
                          key={g.key}
                          type="button"
                          onClick={() => addCondition(g.display_name, g.key)}
                          className="text-[12px] px-2.5 py-1 rounded-full bg-slate-100 hover:bg-primary-soft hover:text-primary text-text cursor-pointer"
                        >
                          + {g.display_name}
                        </button>
                      ))}
                  </div>
                </div>

                {guidedConditions.length > 0 && (
                  <Select
                    label="Headline condition (shown in the red emergency banner)"
                    value={profile.headline_condition_key || ''}
                    onChange={(e) =>
                      setProfile({ ...profile, headline_condition_key: e.target.value || null })
                    }
                  >
                    {guidedConditions.map((c) => (
                      <option key={c.guidance_key} value={c.guidance_key || ''}>
                        {c.label}
                      </option>
                    ))}
                  </Select>
                )}

                {/* Critical Medications (max 8) */}
                <div className="space-y-2">
                  <span className="block text-[13px] font-medium text-text">
                    Critical medications ({profile.critical_medications.length} / 8 max)
                  </span>
                  <div className="space-y-2">
                    {profile.critical_medications.map((m, idx) => (
                      <div
                        key={`${m.name}-${idx}`}
                        className="flex items-center justify-between rounded-lg border border-border bg-slate-50 px-3 py-2 text-[14px]"
                      >
                        <span>
                          <strong>{m.name}</strong> {m.dose && <span className="text-muted">· {m.dose}</span>}
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            setProfile({
                              ...profile,
                              critical_medications: profile.critical_medications.filter(
                                (_, i) => i !== idx
                              ),
                            })
                          }
                          aria-label={`Remove ${m.name}`}
                          className="p-1 text-muted hover:text-danger cursor-pointer"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    ))}
                  </div>
                  {profile.critical_medications.length < 8 && (
                    <div className="flex flex-wrap gap-2">
                      <input
                        type="text"
                        value={medNameDraft}
                        onChange={(e) => setMedNameDraft(e.target.value)}
                        placeholder="Medicine name"
                        className="flex-1 min-w-[160px] rounded-lg border border-border px-3 py-2 text-[14px] min-h-[42px]"
                      />
                      <input
                        type="text"
                        value={medDoseDraft}
                        onChange={(e) => setMedDoseDraft(e.target.value)}
                        placeholder="Dose (e.g. 500 mg)"
                        className="w-40 rounded-lg border border-border px-3 py-2 text-[14px] min-h-[42px]"
                      />
                      <Button size="sm" variant="secondary" onClick={addMedication}>
                        <Plus className="w-4 h-4" /> Add
                      </Button>
                    </div>
                  )}
                </div>

                {/* Notes (200 char counter) */}
                <div className="space-y-1.5">
                  <div className="flex justify-between text-[13px]">
                    <span className="font-medium text-text">Responder notes</span>
                    <span className="text-muted">{profile.notes.length} / 200</span>
                  </div>
                  <textarea
                    rows={2}
                    maxLength={200}
                    value={profile.notes}
                    onChange={(e) => setProfile({ ...profile, notes: e.target.value })}
                    placeholder="Short instruction for responders (e.g. Check blood sugar first)"
                    className="w-full rounded-lg border border-border px-3 py-2 text-[14px] bg-surface"
                  />
                </div>

                <div className="flex justify-end pt-2 border-t border-border">
                  <Button onClick={handleSaveProfile} disabled={savingProfile}>
                    {savingProfile ? 'Saving…' : 'Save emergency profile'}
                  </Button>
                </div>
              </Card>
            </>
          )}

          {activeTab === 'contacts' && (
            <Card className="p-5 space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-[17px] font-semibold text-text">Emergency contacts (max 2)</h2>
                  <p className="text-[13px] text-muted">
                    Contacts receive an email alert when your QR is scanned. Their phone is shown for tap-to-call.
                  </p>
                </div>
                {contacts.length < 2 && (
                  <Button
                    size="sm"
                    onClick={() =>
                      setEditingContact({ name: '', relation: '', email: '', phone: '', telegram_chat_id: '' })
                    }
                  >
                    <Plus className="w-4 h-4" /> Add contact
                  </Button>
                )}
              </div>

              {contacts.length === 0 ? (
                <div className="rounded-xl border border-dashed border-border p-6 text-center text-[13px] text-muted">
                  No emergency contacts added yet. Add up to 2 family contacts.
                </div>
              ) : (
                <div className="space-y-3">
                  {contacts.map((c) => (
                    <div
                      key={c.id}
                      className="rounded-xl border border-border p-4 flex flex-wrap items-center justify-between gap-3"
                    >
                      <div>
                        <p className="text-[15px] font-semibold text-text">
                          {c.name} <Badge tone="neutral">{c.relation}</Badge>
                        </p>
                        <p className="text-[13px] text-muted mt-0.5">
                          {c.email} {c.phone ? `· ${c.phone}` : ''}
                        </p>
                      </div>
                      <div className="flex gap-2">
                        <Button size="sm" variant="secondary" onClick={() => setEditingContact(c)}>
                          Edit
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => handleDeleteContact(c.id)}
                          className="text-danger hover:bg-danger-soft"
                        >
                          <Trash2 className="w-4 h-4" />
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              <div className="pt-4 border-t border-border flex flex-wrap items-center justify-between gap-3">
                <label className="flex items-center gap-3 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={profile.notify_on_scan}
                    onChange={async (e) => {
                      const next = { ...profile, notify_on_scan: e.target.checked };
                      setProfile(next);
                      await api.updateEmergencyProfile(next);
                      showToast('Alert preference updated.');
                    }}
                    className="h-4 w-4 accent-primary"
                  />
                  <span className="text-[14px] font-medium text-text">
                    Notify contacts when the QR is scanned
                  </span>
                </label>

                <Button
                  size="sm"
                  variant="secondary"
                  disabled={contacts.length === 0}
                  onClick={async () => {
                    await api.sendTestAlert();
                    showToast('Test alert sent to your configured contacts.');
                  }}
                >
                  <Send className="w-4 h-4" /> Send test alert
                </Button>
              </div>
            </Card>
          )}

          {activeTab === 'qr' && (
            <Card className="p-5 space-y-5">
              <h2 className="text-[17px] font-semibold text-text">Manage your QR token</h2>
              <p className="text-[14px] text-muted">
                Your QR holds only a random token URL. Rotating it invalidates any previously printed or shared QR immediately.
              </p>
              {qrError || !qr ? (
                <div role="alert" className="space-y-3">
                  <p className="text-[14px] text-danger">Emergency QR could not be loaded.</p>
                  <Button variant="secondary" onClick={loadAll}>
                    Retry
                  </Button>
                </div>
              ) : !qr.active ? (
                <Button onClick={handleGenerateQr}>Generate Emergency QR</Button>
              ) : (
                <div className="space-y-4">
                  <div className="flex items-center gap-2">
                    <div className="flex-1 min-w-0 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-border p-3 text-[13px] font-mono break-all">
                      {qr.url}
                    </div>
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={async () => {
                        if (!qr.url) return;
                        try {
                          await navigator.clipboard.writeText(qr.url);
                          setCopiedUrl(true);
                          setTimeout(() => setCopiedUrl(false), 2000);
                        } catch {
                          showToast('Could not copy URL.', 'error');
                        }
                      }}
                    >
                      {copiedUrl ? <Check className="w-4 h-4 text-success" /> : <Copy className="w-4 h-4" />}
                      {copiedUrl ? 'Copied' : 'Copy'}
                    </Button>
                  </div>
                  <div className="flex flex-wrap gap-3">
                    <Button variant="secondary" onClick={() => setPrintCardOpen(true)}>
                      <Printer className="w-4 h-4" /> Print wallet card
                    </Button>
                    <Button variant="danger" onClick={() => setRotateOpen(true)}>
                      <RefreshCw className="w-4 h-4" /> Rotate QR
                    </Button>
                  </div>
                </div>
              )}
            </Card>
          )}
        </div>

        {/* Right persistent QR card */}
        <div className="lg:col-span-4">
          {qrError || !qr ? (
            <Card className="p-5 space-y-3" role="alert">
              <h3 className="text-[16px] font-semibold text-text">Emergency QR unavailable</h3>
              <p className="text-[13px] text-muted">Your profile and contacts are still available.</p>
              <Button size="sm" variant="secondary" onClick={loadAll}>
                Retry
              </Button>
            </Card>
          ) : (
            <QRCard
              url={qr.url}
              qrPngBase64={qr.qr_png_base64}
              active={qr.active}
              lastScannedAt={qr.last_scanned_at}
              scanCount={qr.scan_count}
              patientLabel={user?.full_name || 'Patient'}
              bloodGroup={profile.blood_group}
              onDownload={() => {
                api.downloadEmergencyQrAudit().catch(() => {});
              }}
              onPrintCard={() => setPrintCardOpen(true)}
            />
          )}
        </div>
      </div>

      {/* Add / Edit Contact Modal */}
      <Modal
        open={Boolean(editingContact)}
        onClose={() => setEditingContact(null)}
        title={editingContact?.id ? 'Edit emergency contact' : 'Add emergency contact'}
      >
        {editingContact && (
          <div className="space-y-3.5">
            <Input
              label="Name"
              required
              value={editingContact.name || ''}
              onChange={(e) => setEditingContact({ ...editingContact, name: e.target.value })}
            />
            <Input
              label="Relation"
              required
              value={editingContact.relation || ''}
              onChange={(e) => setEditingContact({ ...editingContact, relation: e.target.value })}
              placeholder="e.g. Mother, Brother, Spouse"
            />
            <Input
              label="Email (required for scan alerts)"
              type="email"
              required
              value={editingContact.email || ''}
              onChange={(e) => setEditingContact({ ...editingContact, email: e.target.value })}
            />
            <Input
              label="Phone (for one-tap call on emergency page)"
              type="tel"
              value={editingContact.phone || ''}
              onChange={(e) => setEditingContact({ ...editingContact, phone: e.target.value })}
            />
            <Input
              label="Telegram chat ID (optional)"
              value={editingContact.telegram_chat_id || ''}
              onChange={(e) =>
                setEditingContact({ ...editingContact, telegram_chat_id: e.target.value })
              }
            />
            <div className="flex justify-end gap-2 pt-2">
              <Button variant="secondary" onClick={() => setEditingContact(null)}>
                Cancel
              </Button>
              <Button onClick={handleSaveContact} disabled={savingContact}>
                {savingContact ? 'Saving…' : 'Save contact'}
              </Button>
            </div>
          </div>
        )}
      </Modal>

      {/* Responder Preview Modal */}
      <Modal
        open={Boolean(previewPayload)}
        onClose={() => setPreviewPayload(null)}
        title="Responder view preview"
        maxWidth="max-w-md"
      >
        {previewPayload && (
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-2">
              <div className="rounded-lg bg-danger text-white py-2.5 text-center font-semibold text-[13px]">
                Call 108 ambulance
              </div>
              <div className="rounded-lg bg-navy text-white py-2.5 text-center font-semibold text-[13px]">
                Call 112
              </div>
            </div>
            <div>
              <p className="text-[20px] font-bold text-text">
                {previewPayload.first_name} {previewPayload.surname_initial}.
              </p>
              <p className="text-[14px] text-muted">
                {previewPayload.age} · {previewPayload.blood_group} (patient-reported)
              </p>
            </div>
            {previewPayload.headline && (
              <div className="rounded-xl bg-danger-soft border border-red-200 p-3.5">
                <p className="text-[13px] font-bold text-danger flex items-center gap-1.5">
                  <ShieldAlert className="w-4 h-4" /> {previewPayload.headline.title}
                </p>
                <p className="text-[13px] text-text mt-1">{previewPayload.headline.text}</p>
              </div>
            )}
            <div className="text-[13px] space-y-1.5">
              <p>
                <strong>Allergies:</strong>{' '}
                {previewPayload.allergies.length > 0 ? previewPayload.allergies.join(', ') : 'None known'}
              </p>
              <p>
                <strong>Meds:</strong>{' '}
                {previewPayload.medications.length > 0
                  ? previewPayload.medications.map((m) => `${m.name} ${m.dose}`).join(', ')
                  : 'None listed'}
              </p>
              {previewPayload.contacts[0] && (
                <p className="flex items-center gap-1.5">
                  <Phone className="w-3.5 h-3.5 text-primary" />
                  <strong>Family:</strong> {previewPayload.contacts[0].name} (
                  {previewPayload.contacts[0].relation})
                </p>
              )}
            </div>
            <p className="text-[11px] text-muted border-t border-border pt-2">
              {previewPayload.blood_group_note}
            </p>
          </div>
        )}
      </Modal>

      <ConfirmDialog
        open={rotateOpen}
        onClose={() => setRotateOpen(false)}
        onConfirm={handleRotateQr}
        title="Rotate Emergency QR?"
        description="The old QR will stop working immediately. You will need to print or share the new QR."
        confirmLabel="Rotate QR"
        danger
        loading={rotating}
      />

      <PrintCardModal
        open={printCardOpen}
        onClose={() => setPrintCardOpen(false)}
        qr={qr}
        profile={profile}
        guidanceMeta={guidanceMeta}
        patientLabel={user?.full_name || 'Patient'}
      />
    </div>
  );
}
