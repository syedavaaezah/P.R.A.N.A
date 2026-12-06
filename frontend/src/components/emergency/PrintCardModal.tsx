import { Printer, ShieldAlert } from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import type { EmergencyProfile, EmergencyQrInfo, GuidanceConditionMeta } from '../../api/types';
import { Button, Modal } from '../ui';

export interface PrintCardModalProps {
  open: boolean;
  onClose: () => void;
  qr: EmergencyQrInfo | null;
  profile: EmergencyProfile | null;
  guidanceMeta: GuidanceConditionMeta[];
  patientLabel: string;
}

export function PrintCardModal({
  open,
  onClose,
  qr,
  profile,
  guidanceMeta,
  patientLabel,
}: PrintCardModalProps) {
  if (!qr || !qr.active || !qr.url) return null;

  const bloodGroup =
    profile?.blood_group && profile.blood_group !== 'unknown'
      ? profile.blood_group
      : 'Not set';

  const headlineLabel = profile?.headline_condition_key
    ? profile.conditions.find((c) => c.guidance_key === profile.headline_condition_key)?.label ||
      guidanceMeta.find((g) => g.key === profile.headline_condition_key)?.display_name ||
      profile.headline_condition_key
    : profile?.conditions[0]?.label || 'None listed';

  return (
    <Modal open={open} onClose={onClose} title="Wallet Emergency Card Preview" maxWidth="max-w-2xl">
      <div className="space-y-4">
        <p className="text-[13px] text-muted print:hidden">
          Print this page and fold along the center line to keep a wallet-sized emergency card with your scannable QR code.
        </p>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          {/* Card Front */}
          <div className="flex flex-col justify-between rounded-xl border-2 border-navy bg-white text-slate-900 p-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-navy">
                <ShieldAlert className="w-4 h-4 text-danger" aria-hidden="true" />
                <span className="text-[12px] font-bold tracking-wide">PRANA EMERGENCY ID</span>
              </div>
              <span className="rounded bg-danger-soft px-2 py-0.5 text-[10px] font-bold text-danger">
                SCAN FOR HELP
              </span>
            </div>

            <div className="my-3 flex items-center gap-3">
              <div className="shrink-0 rounded-lg border border-slate-200 bg-white p-1.5">
                {qr.qr_png_base64 ? (
                  <img
                    src={`data:image/png;base64,${qr.qr_png_base64}`}
                    alt="Wallet emergency QR code"
                    className="w-24 h-24 object-contain"
                  />
                ) : (
                  <QRCodeSVG
                    value={qr.url}
                    size={96}
                    bgColor="#FFFFFF"
                    fgColor="#0F172A"
                    level="M"
                  />
                )}
              </div>
              <div className="min-w-0 space-y-1 text-[12px]">
                <p className="font-semibold text-slate-900 truncate">{patientLabel}</p>
                <p>
                  <span className="text-slate-500">Blood group:</span>{' '}
                  <span className="font-bold">{bloodGroup}</span>
                </p>
                <p className="truncate">
                  <span className="text-slate-500">Key condition:</span>{' '}
                  <span className="font-semibold">{headlineLabel}</span>
                </p>
                <p className="text-[11px] text-slate-500">
                  Scan QR for first-aid steps, medicines &amp; family contacts.
                </p>
              </div>
            </div>

            <div className="border-t border-slate-200 pt-2 text-[10px] text-slate-500">
              Emergency numbers: Ambulance 108 · National Emergency 112
            </div>
          </div>

          {/* Card Back */}
          <div className="flex flex-col justify-between rounded-xl border-2 border-dashed border-border bg-slate-50 dark:bg-slate-800/40 p-4">
            <div>
              <p className="text-[12px] font-bold uppercase tracking-wide text-navy dark:text-slate-200">
                For First Responders
              </p>
              <ol className="mt-2 list-decimal space-y-1 pl-4 text-[12px] text-text">
                <li>Scan the QR on the front with any phone camera.</li>
                <li>Opening the link alerts the patient&apos;s family.</li>
                <li>
                  Follow the <strong>Help now</strong> Do/Don&apos;t steps and call <strong>108</strong> if needed.
                </li>
              </ol>
            </div>
            <div className="mt-3 rounded-lg bg-surface border border-border p-2 text-[10px] text-muted">
              <p className="font-semibold text-text">Direct Emergency URL</p>
              <p className="mt-0.5 break-all font-mono">{qr.url}</p>
            </div>
          </div>
        </div>

        <div className="flex justify-end gap-2 pt-2 print:hidden">
          <Button variant="secondary" onClick={onClose}>
            Close
          </Button>
          <Button onClick={() => window.print()}>
            <Printer className="w-4 h-4" /> Print wallet card
          </Button>
        </div>
      </div>
    </Modal>
  );
}
