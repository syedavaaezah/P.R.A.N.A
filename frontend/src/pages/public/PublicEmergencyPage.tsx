import { useEffect, useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  Phone,
  ShieldAlert,
  CheckCircle2,
  XCircle,
  ChevronDown,
  ChevronRight,
  AlertTriangle,
  Loader2,
  ArrowLeft,
} from 'lucide-react';
import type { PublicEmergencyPayload, PublicScanResponse } from '../../api/types';
import { api } from '../../api/client';
import { useAuth } from '../../lib/authContext';
import { formatDate, formatTime } from '../../lib/format';
import { PublicLayout } from '../../layout/PublicLayout';
import { Badge, BottomSheet, Card, Skeleton } from '../../components/ui';

type SheetMode = 'sending' | 'sent' | 'cooldown' | 'failed' | 'no_contacts' | 'disabled';

export function PublicEmergencyPage() {
  const { token } = useParams<{ token: string }>();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { user } = useAuth();
  const canReturnToQr = Boolean(user) || searchParams.get('from') === 'emergency';

  const [data, setData] = useState<PublicEmergencyPayload | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<'help' | 'details'>('help');
  const [expandedExtra, setExpandedExtra] = useState<Record<string, boolean>>({});

  // Scan & bottom-sheet state (no location, no map, no hospitals in v4)
  const [scanResult, setScanResult] = useState<PublicScanResponse | null>(null);
  const [sheetOpen, setSheetOpen] = useState(true);
  const [sheetMode, setSheetMode] = useState<SheetMode>('sending');
  const scannedTokenRef = useRef<string | null>(null);

  useEffect(() => {
    if (!token) return;
    let active = true;
    setLoading(true);
    api
      .getPublicEmergency(token)
      .then((payload) => {
        if (!active) return;
        setData(payload);
        setLoading(false);
        setSheetMode('sending');
        setSheetOpen(true);

        // Guard against React StrictMode double-invocation firing /scan twice
        if (scannedTokenRef.current === token) return;
        scannedTokenRef.current = token;

        // Trigger the family alert email once from page JS
        api
          .triggerPublicScan(token)
          .then((res) => {
            if (!active) return;
            setScanResult(res);
            if (res.status === 'sent' || res.status === 'partial') setSheetMode('sent');
            else if (res.status === 'cooldown' || res.status === 'suppressed_cooldown') setSheetMode('cooldown');
            else if (res.status === 'no_contacts') setSheetMode('no_contacts');
            else if (res.status === 'disabled') setSheetMode('disabled');
            else setSheetMode('failed');
          })
          .catch(() => {
            if (active) setSheetMode('failed');
          });
      })
      .catch(() => {
        if (active) {
          setNotFound(true);
          setLoading(false);
        }
      });

    return () => {
      active = false;
    };
  }, [token]);

  const handleRetryAlert = async () => {
    if (!token) return;
    setSheetMode('sending');
    try {
      const res = await api.retryPublicAlert(token);
      setScanResult(res);
      if (res.status === 'sent' || res.status === 'partial') setSheetMode('sent');
      else if (res.status === 'cooldown' || res.status === 'suppressed_cooldown') setSheetMode('cooldown');
      else if (res.status === 'no_contacts') setSheetMode('no_contacts');
      else if (res.status === 'disabled') setSheetMode('disabled');
      else setSheetMode('failed');
    } catch {
      setSheetMode('failed');
    }
  };

  if (loading) {
    return (
      <PublicLayout>
        <div className="space-y-4">
          <Skeleton className="h-12" />
          <Skeleton className="h-28" />
          <Skeleton className="h-64" />
        </div>
      </PublicLayout>
    );
  }

  if (notFound || !data) {
    return (
      <PublicLayout>
        <div className="space-y-4 mt-4">
          {canReturnToQr && (
            <button
              type="button"
              onClick={() => navigate('/emergency')}
              className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-surface px-3 py-1.5 text-[13px] font-medium text-text hover:bg-slate-100 transition-colors cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4 text-primary" /> Back to Emergency QR
            </button>
          )}
          <Card className="p-8 text-center space-y-3">
            <AlertTriangle className="w-8 h-8 text-warning mx-auto" />
            <h1 className="text-[20px] font-bold text-text">This link is no longer valid</h1>
            <p className="text-[14px] text-muted">
              The emergency QR may have been rotated or does not exist. In an emergency, call 108 or 112 directly.
            </p>
            <div className="grid grid-cols-2 gap-3 pt-2">
              <a
                href="tel:108"
                className="inline-flex items-center justify-center gap-2 rounded-lg bg-danger text-white py-3 font-semibold text-[14px]"
              >
                <Phone className="w-4 h-4" /> Call 108
              </a>
              <a
                href="tel:112"
                className="inline-flex items-center justify-center gap-2 rounded-lg bg-navy text-white py-3 font-semibold text-[14px]"
              >
                <Phone className="w-4 h-4" /> Call 112
              </a>
            </div>
          </Card>
        </div>
      </PublicLayout>
    );
  }

  const headlineGuide =
    data.guidance.find((g) => g.key === data.headline?.key) || data.guidance[0] || null;
  const otherGuidance = data.guidance.filter((g) => g.key !== headlineGuide?.key);
  const firstContact = data.contacts[0];
  const secondContact = data.contacts[1];

  const alertStatusText = (() => {
    if (sheetMode === 'sending') return 'Sending alert…';
    if (sheetMode === 'sent') {
      return `Alert sent to ${scanResult?.contact_count ?? data.contacts.length} contact${
        (scanResult?.contact_count ?? data.contacts.length) === 1 ? '' : 's'
      } at ${formatTime(scanResult?.notified_at)}`;
    }
    if (sheetMode === 'cooldown') return 'Contacts were recently notified.';
    if (sheetMode === 'no_contacts') return 'No contacts set.';
    if (sheetMode === 'disabled') return 'Scan alerts turned off by owner.';
    return 'We could not alert family';
  })();

  return (
    <PublicLayout>
      <div className="space-y-4 pb-24">
        {canReturnToQr && (
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => navigate('/emergency')}
              className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-surface px-3 py-1.5 text-[13px] font-medium text-text hover:bg-slate-100 transition-colors cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4 text-primary" /> Back to Emergency QR
            </button>
            <span className="text-[11px] font-medium text-muted">Previewing responder view</span>
          </div>
        )}

        {/* 1. Top call row */}
        <div className="grid grid-cols-2 gap-2.5">
          <a
            href={`tel:${data.emergency_numbers.ambulance}`}
            className="inline-flex items-center justify-center gap-2 rounded-xl bg-danger text-white py-3 px-3 font-semibold text-[14px] min-h-[48px] shadow-xs"
          >
            <Phone className="w-4 h-4" /> Call 108 ambulance
          </a>
          <a
            href={`tel:${data.emergency_numbers.general}`}
            className="inline-flex items-center justify-center gap-2 rounded-xl bg-navy text-white py-3 px-3 font-semibold text-[14px] min-h-[48px] shadow-xs"
          >
            <Phone className="w-4 h-4" /> Call 112
          </a>
        </div>

        {/* 2. Identity + blood group */}
        <Card className="p-4 space-y-3">
          <div className="flex items-baseline justify-between gap-2">
            <h1 className="text-[24px] font-bold text-text">
              {data.first_name} {data.surname_initial ? `${data.surname_initial}.` : ''}
            </h1>
            <span className="text-[14px] font-semibold text-text">
              {data.age} · <span className="text-danger">{data.blood_group}</span>{' '}
              <span className="font-normal text-muted text-[12px]">(patient-reported)</span>
            </span>
          </div>

          {/* 3. Headline banner */}
          {data.headline && (
            <div className="rounded-xl bg-danger-soft border border-red-200 p-3.5">
              <p className="text-[13px] font-bold text-danger tracking-wide flex items-center gap-1.5">
                <ShieldAlert className="w-4 h-4" /> {data.headline.title}
              </p>
              <p className="text-[14px] text-text mt-1 font-medium">{data.headline.text}</p>
            </div>
          )}

          {/* 4. Summary line */}
          <div className="text-[13px] text-text space-y-1">
            <p>
              <strong>Allergies:</strong>{' '}
              {data.allergies.length > 0 ? data.allergies.join(', ') : 'none known'}
            </p>
            <p>
              <strong>Meds:</strong>{' '}
              {data.medications.length > 0 ? (
                <>
                  {data.medications
                    .slice(0, 3)
                    .map((m) => `${m.name} ${m.dose}`.trim())
                    .join(', ')}
                  {data.medications.length > 3 && ` +${data.medications.length - 3} more`}
                </>
              ) : (
                'none listed'
              )}
            </p>
            {data.notes && (
              <p className="text-muted">
                <strong>Note:</strong> {data.notes}
              </p>
            )}
          </div>

          {/* 5. Alert status line (reopens bottom sheet) */}
          <button
            type="button"
            onClick={() => setSheetOpen(true)}
            className={`w-full text-left rounded-lg px-3 py-2 text-[13px] font-medium flex items-center justify-between cursor-pointer ${
              sheetMode === 'failed' || sheetMode === 'no_contacts'
                ? 'bg-warning-soft text-warning border border-amber-200'
                : 'bg-success-soft text-success border border-green-200'
            }`}
          >
            <span>{alertStatusText}</span>
            <span className="underline text-[12px]">Details</span>
          </button>
        </Card>

        {/* 6. Segmented control: Help now | Medical details */}
        <div className="grid grid-cols-2 rounded-xl bg-slate-200/75 p-1">
          <button
            type="button"
            onClick={() => setTab('help')}
            className={`py-2.5 rounded-lg text-[14px] font-semibold transition-colors cursor-pointer ${
              tab === 'help' ? 'bg-surface text-text shadow-xs' : 'text-muted'
            }`}
          >
            Help now
          </button>
          <button
            type="button"
            onClick={() => setTab('details')}
            className={`py-2.5 rounded-lg text-[14px] font-semibold transition-colors cursor-pointer ${
              tab === 'details' ? 'bg-surface text-text shadow-xs' : 'text-muted'
            }`}
          >
            Medical details
          </button>
        </div>

        {tab === 'help' ? (
          headlineGuide ? (
            <div className="space-y-3">
              <Card className="p-4 space-y-3">
                <p className="text-[13px] text-text">
                  <strong>Look for:</strong> {headlineGuide.look_for}
                </p>

                <div className="rounded-xl bg-success-soft border border-green-200 p-3.5 space-y-2">
                  <p className="text-[13px] font-bold text-success uppercase tracking-wide">DO</p>
                  <ul className="space-y-1.5 text-[14px] text-text">
                    {headlineGuide.do.map((item) => (
                      <li key={item} className="flex items-start gap-2">
                        <CheckCircle2 className="w-4 h-4 text-success shrink-0 mt-0.5" />
                        <span>{item}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                <div className="rounded-xl bg-danger-soft border border-red-200 p-3.5 space-y-2">
                  <p className="text-[13px] font-bold text-danger uppercase tracking-wide">DON’T</p>
                  <ul className="space-y-1.5 text-[14px] text-text">
                    {headlineGuide.dont.map((item) => (
                      <li key={item} className="flex items-start gap-2">
                        <XCircle className="w-4 h-4 text-danger shrink-0 mt-0.5" />
                        <span>{item}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                <div className="rounded-xl border-2 border-danger p-3.5 space-y-2">
                  <p className="text-[13px] font-bold text-danger uppercase tracking-wide">
                    CALL 108 IF
                  </p>
                  <ul className="list-disc pl-5 space-y-1 text-[14px] text-text">
                    {headlineGuide.call_108_if.map((item) => (
                      <li key={item}>{item}</li>
                    ))}
                  </ul>
                </div>
              </Card>

              {otherGuidance.map((og) => {
                const open = Boolean(expandedExtra[og.key]);
                return (
                  <Card key={og.key} className="p-4">
                    <button
                      type="button"
                      onClick={() =>
                        setExpandedExtra((prev) => ({ ...prev, [og.key]: !open }))
                      }
                      className="w-full flex items-center justify-between text-[14px] font-semibold text-text cursor-pointer"
                    >
                      <span>Also: {og.display_name}</span>
                      {open ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
                    </button>
                    {open && (
                      <div className="mt-3 space-y-2 text-[13px] pt-2 border-t border-border">
                        <p>
                          <strong>Look for:</strong> {og.look_for}
                        </p>
                        <p className="font-semibold text-success">DO:</p>
                        <ul className="list-disc pl-5 space-y-0.5">
                          {og.do.map((d) => (
                            <li key={d}>{d}</li>
                          ))}
                        </ul>
                        <p className="font-semibold text-danger">DON’T:</p>
                        <ul className="list-disc pl-5 space-y-0.5">
                          {og.dont.map((d) => (
                            <li key={d}>{d}</li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </Card>
                );
              })}
            </div>
          ) : (
            <Card className="p-5 text-[14px] text-text leading-relaxed">
              No specific guidance on file. If the person is unresponsive or not breathing normally, call 108 and start CPR if you are trained.
            </Card>
          )
        ) : (
          /* Medical details tab */
          <Card className="p-4 divide-y divide-border text-[13px]">
            <div className="py-3 flex justify-between gap-3">
              <div>
                <p className="font-semibold text-text">Allergies</p>
                <p className="text-muted mt-0.5">
                  {data.allergies.length > 0 ? data.allergies.join(', ') : 'None known'}
                </p>
              </div>
              <Badge tone="neutral">Confirmed by patient</Badge>
            </div>
            <div className="py-3 flex justify-between gap-3">
              <div>
                <p className="font-semibold text-text">Medication</p>
                <p className="text-muted mt-0.5">
                  {data.medications.length > 0
                    ? data.medications.map((m) => `${m.name} ${m.dose}`).join(', ')
                    : 'None listed'}
                </p>
              </div>
              <Badge tone="neutral">Confirmed by patient</Badge>
            </div>
            <div className="py-3 flex justify-between gap-3">
              <div>
                <p className="font-semibold text-text">Conditions</p>
                <p className="text-muted mt-0.5">
                  {data.conditions.length > 0
                    ? data.conditions.map((c) => c.label).join(', ')
                    : 'None listed'}
                </p>
              </div>
              <Badge tone="neutral">Confirmed by patient</Badge>
            </div>
            <div className="py-3">
              <p className="font-semibold text-text">Blood group: {data.blood_group}</p>
              <p className="text-[12px] text-muted mt-0.5">{data.blood_group_note}</p>
            </div>
            <div className="py-3 space-y-2">
              <p className="font-semibold text-text">Family contacts</p>
              {data.contacts.length === 0 ? (
                <p className="text-muted">No emergency contacts listed.</p>
              ) : (
                data.contacts.map((c) => (
                  <div key={c.name} className="flex items-center justify-between gap-2">
                    <span>
                      {c.name} <span className="text-muted">({c.relation})</span>
                    </span>
                    {c.phone && (
                      <a
                        href={`tel:${c.phone}`}
                        className="inline-flex items-center gap-1 rounded-lg bg-primary text-white px-3 py-1.5 text-[12px] font-medium"
                      >
                        <Phone className="w-3.5 h-3.5" /> Call
                      </a>
                    )}
                  </div>
                ))
              )}
            </div>
            <div className="pt-3 text-[12px] text-muted">
              Updated {formatDate(data.updated_at)} · Entered by {data.entered_by}
            </div>
          </Card>
        )}

        <p className="text-center text-[11px] text-muted px-2">
          Patient-provided emergency summary · First-aid guidance is general information for responders.
        </p>
      </div>

      {/* Sticky bottom bar (v4: Call Contact 1 & Call Contact 2 or Call 112; NO Hospitals button) */}
      <div className="fixed bottom-0 inset-x-0 z-30 bg-surface border-t border-border p-3">
        <div className="max-w-[480px] mx-auto grid grid-cols-2 gap-2.5">
          {firstContact?.phone ? (
            <a
              href={`tel:${firstContact.phone}`}
              className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-primary text-white py-2.5 px-3 font-semibold text-[13px] min-h-[44px]"
            >
              <Phone className="w-4 h-4" /> Call {firstContact.name} ({firstContact.relation})
            </a>
          ) : (
            <a
              href="tel:108"
              className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-danger text-white py-2.5 px-3 font-semibold text-[13px] min-h-[44px]"
            >
              <Phone className="w-4 h-4" /> Call 108
            </a>
          )}

          {secondContact?.phone ? (
            <a
              href={`tel:${secondContact.phone}`}
              className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-navy text-white py-2.5 px-3 font-semibold text-[13px] min-h-[44px]"
            >
              <Phone className="w-4 h-4" /> Call {secondContact.name} ({secondContact.relation})
            </a>
          ) : (
            <a
              href="tel:112"
              className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-navy text-white py-2.5 px-3 font-semibold text-[13px] min-h-[44px]"
            >
              <Phone className="w-4 h-4" /> Call 112
            </a>
          )}
        </div>
      </div>

      {/* Bottom Sheet: Emergency profile opened (v4 states: A, A0, A1, C, E) */}
      <BottomSheet
        open={sheetOpen}
        onClose={() => setSheetOpen(false)}
        title="Emergency profile opened"
      >
        <div className="space-y-4">
          {sheetMode === 'sending' && (
            <div className="rounded-xl bg-primary-soft border border-cyan-200 p-3.5 flex items-center gap-2.5 text-[14px] text-primary font-medium">
              <Loader2 className="w-4 h-4 animate-spin" /> Alerting family…
            </div>
          )}

          {sheetMode === 'sent' && (
            <div className="rounded-xl bg-success-soft border border-green-200 p-3.5 text-[14px] text-success font-medium">
              Alert sent to {scanResult?.contact_count ?? data.contacts.length} family contact
              {(scanResult?.contact_count ?? data.contacts.length) === 1 ? '' : 's'} at{' '}
              {formatTime(scanResult?.notified_at)}.
            </div>
          )}

          {sheetMode === 'cooldown' && (
            <div className="rounded-xl bg-slate-100 border border-border p-3.5 text-[14px] text-text font-medium">
              Family was notified a few minutes ago.
            </div>
          )}

          {sheetMode === 'disabled' && (
            <div className="rounded-xl bg-slate-100 border border-border p-3.5 text-[14px] text-text font-medium">
              Automatic scan alerts are turned off by the owner.
            </div>
          )}

          {sheetMode === 'failed' && (
            <div className="rounded-xl bg-warning-soft border border-amber-200 p-3.5 text-[14px] text-warning font-medium">
              We could not alert their family. Please call them directly.
            </div>
          )}

          {sheetMode === 'no_contacts' && (
            <div className="rounded-xl bg-warning-soft border border-amber-200 p-3.5 text-[14px] text-warning font-medium">
              No family contacts are set up. Call 108 or 112.
            </div>
          )}

          {(sheetMode === 'sent' || sheetMode === 'sending' || sheetMode === 'cooldown' || sheetMode === 'disabled') && (
            <div className="space-y-2.5">
              <p className="text-[14px] text-text">
                Family has been told this QR was scanned.
              </p>
              <a
                href="tel:108"
                className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-danger text-white py-2.5 font-semibold text-[14px] min-h-[44px]"
              >
                <Phone className="w-4 h-4" /> Call 108 ambulance
              </a>
              {firstContact?.phone && (
                <a
                  href={`tel:${firstContact.phone}`}
                  className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-primary text-white py-2.5 font-semibold text-[14px] min-h-[44px]"
                >
                  <Phone className="w-4 h-4" /> Call {firstContact.name} ({firstContact.relation})
                </a>
              )}
              <button
                type="button"
                onClick={() => setSheetOpen(false)}
                className="w-full text-center text-[13px] font-medium text-primary hover:underline py-1.5 cursor-pointer"
              >
                View profile
              </button>
            </div>
          )}

          {sheetMode === 'failed' && (
            <div className="space-y-2">
              <a
                href="tel:108"
                className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-danger text-white py-2.5 font-semibold text-[14px] min-h-[44px]"
              >
                <Phone className="w-4 h-4" /> Call 108 ambulance
              </a>
              {data.contacts.map((c) =>
                c.phone ? (
                  <a
                    key={c.name}
                    href={`tel:${c.phone}`}
                    className="w-full inline-flex items-center justify-center gap-2 rounded-lg border border-border bg-surface text-text py-2.5 font-semibold text-[14px] min-h-[44px]"
                  >
                    <Phone className="w-4 h-4 text-primary" /> Call {c.name} ({c.relation})
                  </a>
                ) : null
              )}
              <button
                type="button"
                onClick={handleRetryAlert}
                className="w-full text-center text-[13px] font-medium text-primary hover:underline py-1.5 cursor-pointer"
              >
                Try sending the alert again
              </button>
              <p className="text-[11px] text-muted text-center">
                This can happen with no signal. The profile below still works.
              </p>
            </div>
          )}

          {sheetMode === 'no_contacts' && (
            <div className="space-y-2">
              <a
                href="tel:108"
                className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-danger text-white py-2.5 font-semibold text-[14px] min-h-[44px]"
              >
                <Phone className="w-4 h-4" /> Call 108 ambulance
              </a>
              <a
                href="tel:112"
                className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-navy text-white py-2.5 font-semibold text-[14px] min-h-[44px]"
              >
                <Phone className="w-4 h-4" /> Call 112
              </a>
            </div>
          )}
        </div>
      </BottomSheet>
    </PublicLayout>
  );
}
