import { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  HeartPulse,
  CalendarClock,
  CloudUpload,
  QrCode,
  ShieldCheck,
  Lock,
  Share2,
  ChevronDown,
  FlaskConical,
  CheckCircle2,
  Phone,
  ArrowRight,
} from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import { Button, Card } from '../../components/ui';
import { ThemeToggleButton } from '../../lib/themeContext';

const FAQS = [
  {
    q: 'What does a responder see when scanning my Emergency QR?',
    a: 'Only your minimal critical emergency profile: first name and surname initial, age, blood group, allergies, critical conditions with Do/Don’t guidance, up to 8 medications, and up to 3 family contacts. No full medical history or documents are exposed.',
  },
  {
    q: 'Are my uploaded prescriptions and lab reports sent to external AI services?',
    a: 'Printed English prescriptions and lab reports are processed locally using OpenCV and Tesseract and never leave PRANA. Handwritten prescriptions are only sent to Google Cloud Vision when you explicitly check the per-upload consent box.',
  },
  {
    q: 'How does doctor sharing work?',
    a: 'You choose specific confirmed records and an expiry window (24 hours, 7 days, or 30 days) to generate a read-only link. You can revoke any link immediately from Sharing Links.',
  },
  {
    q: 'How do emergency scan alerts notify my family?',
    a: 'When someone scans your Emergency QR, PRANA immediately emails your configured emergency contacts with the scan timestamp so they can check in right away.',
  },
];

export function WelcomePage() {
  const [openFaq, setOpenFaq] = useState<number | null>(0);

  return (
    <div className="min-h-screen bg-bg text-text flex flex-col">
      {/* Top Navbar */}
      <header className="sticky top-0 z-40 bg-surface/90 backdrop-blur border-b border-border">
        <div className="max-w-[1160px] mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
          <Link to="/" className="flex items-center gap-2.5 shrink-0">
            <div className="w-9 h-9 rounded-xl bg-primary text-white flex items-center justify-center shadow-xs">
              <HeartPulse className="w-5 h-5" />
            </div>
            <span className="text-[20px] font-bold tracking-tight text-text">PRANA</span>
          </Link>

          <nav className="hidden md:flex items-center gap-7 text-[14px] font-medium text-text">
            <a href="#about" className="hover:text-primary transition-colors">
              About
            </a>
            <a href="#features" className="hover:text-primary transition-colors">
              Features
            </a>
            <a href="#emergency-qr" className="hover:text-primary transition-colors">
              Secure Emergency QR
            </a>
            <a href="#faqs" className="hover:text-primary transition-colors">
              FAQs
            </a>
          </nav>

          <div className="flex items-center gap-2.5">
            <ThemeToggleButton />
            <Link to="/login">
              <Button size="sm" className="px-4">
                Sign In / Register
              </Button>
            </Link>
          </div>
        </div>
      </header>

      {/* Hero Section */}
      <section className="relative overflow-hidden border-b border-border/60 bg-gradient-to-b from-primary-soft/55 via-bg to-bg">
        <div className="max-w-[1160px] mx-auto px-4 sm:px-6 py-12 lg:py-16 grid grid-cols-1 lg:grid-cols-12 gap-10 items-center">
          {/* Left copy */}
          <div className="lg:col-span-5 space-y-6">
            <h1 className="text-[32px] sm:text-[40px] font-bold leading-[1.14] tracking-tight text-text">
              PRANA - Making medical records accessible when every second counts
            </h1>
            <p className="text-[16px] text-muted leading-relaxed">
              Empowering you to seamlessly track, manage, and share your health timeline, medical
              records, and emergency data in one secure place.
            </p>
            <div className="flex flex-wrap items-center gap-3 pt-1">
              <Link to="/register">
                <Button size="lg" className="px-6">
                  Get Started
                </Button>
              </Link>
              <a href="#features">
                <Button size="lg" variant="secondary" className="px-6">
                  Learn More
                </Button>
              </a>
            </div>
            <div className="flex flex-wrap items-center gap-4 text-[12px] text-muted pt-1">
              <span className="inline-flex items-center gap-1.5">
                <Lock className="w-3.5 h-3.5 text-primary" /> Encrypted at rest
              </span>
              <span className="inline-flex items-center gap-1.5">
                <ShieldCheck className="w-3.5 h-3.5 text-success" /> 3-tier access control
              </span>
            </div>
          </div>

          {/* Right layered dashboard preview + illustration matching inspiration */}
          <div className="lg:col-span-7 relative">
            <div className="relative mx-auto max-w-[640px] pt-4 pb-8 px-2 sm:px-6">
              {/* Background soft glow */}
              <div className="absolute inset-4 rounded-full bg-primary/10 blur-3xl -z-10" />

              {/* Main dashboard mockup card */}
              <Card className="p-4 sm:p-5 shadow-xl border-border/90 relative">
                <div className="flex items-center justify-between border-b border-border pb-3 mb-3">
                  <div className="flex items-center gap-2">
                    <div className="w-6 h-6 rounded-md bg-primary text-white flex items-center justify-center">
                      <HeartPulse className="w-3.5 h-3.5" />
                    </div>
                    <span className="text-[13px] font-bold text-text">PRANA</span>
                    <span className="text-[11px] text-muted ml-2 hidden sm:inline">
                      Good evening, Rohan!
                    </span>
                  </div>
                  <span className="rounded-md bg-primary text-white px-2.5 py-1 text-[11px] font-medium">
                    + Upload document
                  </span>
                </div>

                {/* Mini stat strip */}
                <div className="grid grid-cols-3 gap-2 mb-3">
                  <div className="rounded-lg border border-border bg-slate-50 p-2 text-center">
                    <p className="text-[16px] font-bold text-text">6</p>
                    <p className="text-[10px] text-muted">Documents</p>
                  </div>
                  <div className="rounded-lg border border-border bg-slate-50 p-2 text-center">
                    <p className="text-[16px] font-bold text-success">6</p>
                    <p className="text-[10px] text-muted">Confirmed</p>
                  </div>
                  <div className="rounded-lg border border-amber-200 bg-warning-soft p-2 text-center">
                    <p className="text-[16px] font-bold text-warning">1</p>
                    <p className="text-[10px] text-muted">Needs Review</p>
                  </div>
                </div>

                {/* Schedule + Family/Doctor Illustration */}
                <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
                  <div className="sm:col-span-6 space-y-2">
                    <p className="text-[11px] font-semibold text-text">Medication Schedule</p>
                    <div className="rounded-lg border border-border p-2 flex items-center justify-between text-[11px]">
                      <div>
                        <p className="font-semibold text-text">Metformin 500 mg</p>
                        <p className="text-muted text-[10px]">After Breakfast · 8:30 AM</p>
                      </div>
                      <span className="rounded-full bg-success-soft text-success px-2 py-0.5 text-[10px] font-medium">
                        Taken
                      </span>
                    </div>
                    <div className="rounded-lg border border-border p-2 flex items-center justify-between text-[11px]">
                      <div>
                        <p className="font-semibold text-text">Telmisartan 40 mg</p>
                        <p className="text-muted text-[10px]">After Breakfast · 8:30 AM</p>
                      </div>
                      <span className="rounded-full bg-primary-soft text-primary px-2 py-0.5 text-[10px] font-medium">
                        Upcoming
                      </span>
                    </div>
                  </div>

                  {/* Family & Doctor SVG illustration */}
                  <div className="sm:col-span-6 flex justify-center">
                    <svg
                      viewBox="0 0 240 160"
                      className="w-full max-w-[220px] h-auto"
                      aria-hidden="true"
                    >
                      <ellipse cx="120" cy="148" rx="98" ry="8" fill="#0E7490" fillOpacity="0.12" />
                      {/* Mother */}
                      <circle cx="52" cy="54" r="14" fill="#E2A87E" />
                      <path d="M36 52c0-11 8-18 16-18s16 7 16 18c-3-4-8-6-16-6s-13 2-16 6z" fill="#1E293B" />
                      <path d="M34 72c0-4 6-6 18-6s18 2 18 6l4 72H30l4-72z" fill="#0E7490" />
                      <path d="M36 72l28 40-6 32H34z" fill="#38BDF8" fillOpacity="0.35" />
                      {/* Father */}
                      <circle cx="96" cy="46" r="15" fill="#D99B72" />
                      <path d="M81 42c1-10 8-16 15-16s14 6 15 16c-4-4-9-5-15-5s-11 1-15 5z" fill="#1E293B" />
                      <path d="M76 66c0-4 8-6 20-6s20 2 20 6l4 78H72l4-78z" fill="#1E3A5F" />
                      {/* Child */}
                      <circle cx="132" cy="84" r="11" fill="#E2A87E" />
                      <path d="M120 98c0-3 5-5 12-5s12 2 12 5l2 46h-28l2-46z" fill="#0891B2" />
                      {/* Doctor */}
                      <circle cx="184" cy="48" r="14" fill="#E5AE87" />
                      <path d="M169 45c1-10 7-16 15-16s14 6 15 16c-4-4-9-5-15-5s-11 1-15 5z" fill="#334155" />
                      <path d="M164 66c0-4 8-6 20-6s20 2 20 6l4 78h-48l4-78z" fill="#FFFFFF" stroke="#CBD5E1" strokeWidth="1.5" />
                      <path d="M174 66v16c0 6 5 10 10 10s10-4 10-10V66" fill="none" stroke="#0E7490" strokeWidth="2.2" />
                      <rect x="150" y="92" width="18" height="24" rx="3" fill="#0E7490" />
                    </svg>
                  </div>
                </div>
              </Card>

              {/* Floating Lab Trends mini card (bottom-left) */}
              <Card className="hidden sm:block absolute -left-3 bottom-2 w-60 p-3 shadow-lg border-border/95">
                <div className="flex items-center gap-1.5 text-[11px] font-semibold text-text mb-2">
                  <FlaskConical className="w-3.5 h-3.5 text-primary" /> Lab trends
                </div>
                <div className="space-y-1.5 text-[11px]">
                  <div className="flex items-center justify-between">
                    <span className="text-muted">HbA1c</span>
                    <span className="font-semibold text-text">6.8%</span>
                    <span className="rounded bg-warning-soft text-warning px-1.5 py-0.5 text-[10px]">
                      High
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-muted">Haemoglobin</span>
                    <span className="font-semibold text-text">14.0 g/dL</span>
                    <span className="rounded bg-success-soft text-success px-1.5 py-0.5 text-[10px]">
                      Normal
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-muted">LDL</span>
                    <span className="font-semibold text-text">98 mg/dL</span>
                    <span className="rounded bg-success-soft text-success px-1.5 py-0.5 text-[10px]">
                      Normal
                    </span>
                  </div>
                </div>
              </Card>

              {/* Floating Emergency QR mini card (bottom-right) */}
              <Card className="hidden sm:flex flex-col items-center absolute -right-2 bottom-0 w-40 p-3 shadow-lg border-border/95 text-center">
                <span className="text-[11px] font-semibold text-text mb-1.5">Emergency QR Code</span>
                <div className="rounded-lg bg-white p-1.5 border border-slate-200">
                  <QRCodeSVG value="https://prana.health/e/demo" size={68} level="M" />
                </div>
                <span className="text-[10px] font-semibold text-danger mt-1.5">
                  Blood group: O+
                </span>
              </Card>
            </div>
          </div>
        </div>
      </section>

      {/* How PRANA works (3 columns matching inspiration) */}
      <section id="features" className="max-w-[1160px] mx-auto w-full px-4 sm:px-6 py-14 space-y-8">
        <div>
          <h2 className="text-[26px] font-bold tracking-tight text-text">How PRANA works</h2>
          <p className="text-[15px] text-muted mt-1">
            Built for everyday organization and rapid clarity during an emergency.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          <Card className="p-6 space-y-3">
            <div className="w-11 h-11 rounded-full bg-primary-soft text-primary flex items-center justify-center">
              <CalendarClock className="w-5 h-5" />
            </div>
            <h3 className="text-[17px] font-semibold text-text">Track Your Health Timeline</h3>
            <p className="text-[14px] text-muted leading-relaxed">
              View confirmed prescriptions, lab trends with printed reference ranges, and meal-anchored
              medication reminders over time.
            </p>
          </Card>

          <Card className="p-6 space-y-3">
            <div className="w-11 h-11 rounded-full bg-primary-soft text-primary flex items-center justify-center">
              <CloudUpload className="w-5 h-5" />
            </div>
            <h3 className="text-[17px] font-semibold text-text">Secure Document Upload</h3>
            <p className="text-[14px] text-muted leading-relaxed">
              Drag-and-drop or camera-upload printed or handwritten prescriptions and lab reports.
              Verify flagged OCR fields side-by-side before saving.
            </p>
          </Card>

          <Card className="p-6 space-y-3">
            <div className="w-11 h-11 rounded-full bg-primary-soft text-primary flex items-center justify-center">
              <QrCode className="w-5 h-5" />
            </div>
            <h3 className="text-[17px] font-semibold text-text">Emergency QR Code</h3>
            <p className="text-[14px] text-muted leading-relaxed">
              A scanner-ready QR code profile showing blood group, allergies, Do/Don’t guidance, and
              calling up to 3 family contacts while alerting them by email.
            </p>
          </Card>
        </div>
      </section>

      {/* Secure Emergency QR + Doctor Sharing section */}
      <section id="emergency-qr" className="bg-surface border-y border-border">
        <div className="max-w-[1160px] mx-auto px-4 sm:px-6 py-14 grid grid-cols-1 md:grid-cols-2 gap-8 items-center">
          <div className="space-y-4">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-danger-soft text-danger px-3 py-1 text-[12px] font-semibold">
              <Phone className="w-3.5 h-3.5" /> No-login responder view
            </span>
            <h2 className="text-[26px] font-bold tracking-tight text-text">
              Secure Emergency QR & Expiring Doctor Sharing
            </h2>
            <p className="text-[14px] text-muted leading-relaxed">
              Your QR holds only a high-entropy random token URL — never raw medical data. Rotating
              your QR invalidates previous prints immediately, and doctor links stay scoped to the
              exact records you pick.
            </p>
            <ul className="space-y-2 text-[14px] text-text">
              <li className="flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-success shrink-0" />
                <span>One-tap 108 ambulance, 112 emergency, and up to 3 family contacts</span>
              </li>
              <li className="flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-success shrink-0" />
                <span>Automatic email scan notice (“QR was scanned”) with 10-minute cooldown</span>
              </li>
              <li className="flex items-center gap-2">
                <Share2 className="w-4 h-4 text-primary shrink-0" />
                <span>Expiring, revocable doctor links with full access history audit log</span>
              </li>
            </ul>
            <div className="pt-2">
              <Link to="/register">
                <Button>
                  Create your PRANA profile <ArrowRight className="w-4 h-4" />
                </Button>
              </Link>
            </div>
          </div>

          <Card id="about" className="p-6 space-y-3 bg-bg">
            <h3 className="text-[17px] font-semibold text-text">Privacy-first architecture</h3>
            <p className="text-[13px] text-muted leading-relaxed">
              Printed English documents stay local on the PRANA server using OpenCV + Tesseract.
              Handwritten prescriptions use Google Cloud Vision only when you give explicit
              per-upload consent, and every field is flagged for verification.
            </p>
            <p className="text-[13px] text-muted leading-relaxed">
              Original files are encrypted at rest with Fernet and can be deleted anytime while
              keeping your confirmed medical timeline intact.
            </p>
          </Card>
        </div>
      </section>

      {/* FAQs */}
      <section id="faqs" className="max-w-[1160px] mx-auto w-full px-4 sm:px-6 py-14 space-y-6">
        <h2 className="text-[26px] font-bold tracking-tight text-text">Frequently asked questions</h2>
        <div className="space-y-3 max-w-3xl">
          {FAQS.map((item, idx) => {
            const isOpen = openFaq === idx;
            return (
              <Card key={item.q} className="p-4">
                <button
                  type="button"
                  onClick={() => setOpenFaq(isOpen ? null : idx)}
                  className="w-full flex items-center justify-between gap-3 text-left font-semibold text-[15px] text-text cursor-pointer"
                >
                  <span>{item.q}</span>
                  <ChevronDown
                    className={`w-4 h-4 text-muted shrink-0 transition-transform ${
                      isOpen ? 'rotate-180' : ''
                    }`}
                  />
                </button>
                {isOpen && <p className="mt-2.5 text-[14px] text-muted leading-relaxed">{item.a}</p>}
              </Card>
            );
          })}
        </div>
      </section>

      <footer className="mt-auto border-t border-border bg-surface py-5 px-4 sm:px-6">
        <div className="max-w-[1160px] mx-auto flex flex-wrap items-center justify-between gap-3 text-[12px] text-muted">
          <span>
            PRANA · Personal Medical Timeline, Medication Reminders &amp; Emergency QR
          </span>
          <div className="flex items-center gap-4">
            <Link to="/login" className="text-primary hover:underline font-medium">
              Sign In
            </Link>
            <Link to="/register" className="text-primary hover:underline font-medium">
              Register
            </Link>
          </div>
        </div>
      </footer>
    </div>
  );
}
