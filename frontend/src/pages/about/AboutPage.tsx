import { ShieldCheck, Lock, FileText, HeartPulse } from 'lucide-react';
import { Card } from '../../components/ui';

export function AboutPage() {
  return (
    <div className="space-y-6 max-w-3xl">
      <div>
        <h1 className="text-[28px] font-bold tracking-tight text-text">About PRANA</h1>
        <p className="text-[14px] text-muted">
          Personal medical timeline, medication reminders, and rapid emergency response QR.
        </p>
      </div>

      <Card className="p-6 space-y-4">
        <div className="flex items-center gap-2.5">
          <HeartPulse className="w-5 h-5 text-primary" />
          <h2 className="text-[17px] font-semibold text-text">What PRANA does</h2>
        </div>
        <p className="text-[14px] text-text leading-relaxed">
          Medical records are often scattered across paper prescriptions and phone photos. PRANA lets you upload
          printed or handwritten prescriptions and lab reports, verify any low-confidence OCR fields beside the
          original page, track lab trends over time, set meal-anchored medication reminders, share selected records
          with a doctor via expiring links, and carry a scannable Emergency QR card that shows responders critical
          facts and emails family when scanned.
        </p>
      </Card>

      <Card className="p-6 space-y-4">
        <div className="flex items-center gap-2.5">
          <Lock className="w-5 h-5 text-primary" />
          <h2 className="text-[17px] font-semibold text-text">Security &amp; privacy model</h2>
        </div>
        <ul className="list-disc pl-5 space-y-2 text-[14px] text-text">
          <li>
            <strong>Three access tiers:</strong> Public emergency (minimal critical facts only), Shared doctor
            link (only chosen confirmed records until expiry/revocation), and Owner (full history &amp; audit log).
          </li>
          <li>
            <strong>Local printed OCR &amp; consented handwriting:</strong> Printed English documents are read locally
            with Tesseract and never leave PRANA. Handwritten documents are sent to Google Cloud Vision only when
            you explicitly tick the per-upload consent box, and every field is flagged for verification.
          </li>
          <li>
            <strong>High-entropy tokens:</strong> QR and doctor share links use random tokens hashed server-side;
            no medical data is stored inside the QR code itself.
          </li>
          <li>
            <strong>Privacy-first alerts:</strong> Scan alert emails notify family when your QR is scanned without
            exposing private medical history.
          </li>
        </ul>
      </Card>

      <Card className="p-6 space-y-3">
        <div className="flex items-center gap-2.5">
          <FileText className="w-5 h-5 text-primary" />
          <h2 className="text-[17px] font-semibold text-text">Supported formats &amp; capabilities</h2>
        </div>
        <ul className="list-disc pl-5 space-y-1.5 text-[14px] text-text">
          <li>Supports English printed prescriptions, lab reports (JPG, PNG, PDF up to 10 MB), and consented handwritten prescriptions.</li>
          <li>Every extracted prescription or lab report can be reviewed side-by-side or entered using assisted manual entry.</li>
          <li>Web Push notifications work on modern desktop and mobile browsers (add PRANA to Home Screen on iOS).</li>
          <li>Family scan alerts use email notifications and optional Telegram channels.</li>
        </ul>
      </Card>

      <div className="flex items-center gap-2 text-[13px] text-muted">
        <ShieldCheck className="w-4 h-4 text-success" />
        <span>PRANA · Encrypted Personal Health Timeline &amp; Emergency QR</span>
      </div>
    </div>
  );
}
