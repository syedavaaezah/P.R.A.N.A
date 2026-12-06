import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useOutletContext } from 'react-router-dom';
import {
  CloudUpload,
  FileText,
  CheckCircle2,
  AlertCircle,
  Pill,
  Sparkles,
  BarChart3,
  Bell,
  ChevronRight,
  Clock,
  ShieldPlus,
  Check,
  X,
  HeartHandshake,
  Droplets,
  Footprints,
  Moon,
  Apple,
  Sun,
  Activity,
  Salad,
} from 'lucide-react';
import type {
  AdherenceStats,
  DoseStatus,
  EmergencySuggestion,
  HomeSummary,
  InsightItem,
  TodayDose,
  TodayRemindersResponse,
} from '../../api/types';
import { api } from '../../api/client';
import { useAuth } from '../../lib/authContext';
import { getGreeting } from '../../lib/format';
import { Badge, Button, Card, Skeleton } from '../../components/ui';
import { ReminderEditorModal } from '../../components/reminders/ReminderEditorModal';
import { useToast } from '../../components/ui/ToastContext';
import type { LayoutContext } from '../../layout/SidebarLayout';

const HEALTH_TIPS_POOL = [
  {
    title: 'Walk 30 minutes daily',
    detail: 'Light post-meal walks help support healthy blood sugar and cardiovascular fitness.',
    icon: Footprints,
    tone: 'text-primary bg-primary-soft',
  },
  {
    title: 'Keep consistent meal-anchored doses',
    detail: 'Taking regular medicines around the same meal times builds steady daily routines.',
    icon: Clock,
    tone: 'text-success bg-success-soft',
  },
  {
    title: 'Stay hydrated & prioritize fiber',
    detail: 'Adequate water intake and whole-grain fiber support digestion and steady energy.',
    icon: Droplets,
    tone: 'text-primary bg-primary-soft',
  },
  {
    title: 'Aim for 7–8 hours of quality sleep',
    detail: 'Consistent sleep patterns aid metabolic health, blood pressure, and recovery.',
    icon: Moon,
    tone: 'text-warning bg-warning-soft',
  },
  {
    title: 'Fill half your plate with vegetables',
    detail: 'Non-starchy greens and colorful vegetables add potassium, antioxidants, and fiber.',
    icon: Salad,
    tone: 'text-success bg-success-soft',
  },
  {
    title: 'Morning sunlight supports Vitamin D',
    detail: '15–20 minutes of morning daylight helps maintain bone strength and mood.',
    icon: Sun,
    tone: 'text-warning bg-warning-soft',
  },
  {
    title: 'Limit added sugar and refined snacks',
    detail: 'Swapping sugary drinks for water or unsweetened tea helps steady daily glucose.',
    icon: Apple,
    tone: 'text-danger bg-danger-soft',
  },
  {
    title: 'Take short stretch breaks every hour',
    detail: 'Standing and stretching for 2–3 minutes reduces stiffness and improves circulation.',
    icon: Activity,
    tone: 'text-primary bg-primary-soft',
  },
  {
    title: 'Keep a 10-minute wind-down routine',
    detail: 'Dimming screens 30 minutes before bedtime helps you fall asleep faster.',
    icon: Moon,
    tone: 'text-primary bg-primary-soft',
  },
  {
    title: 'Eat protein with every main meal',
    detail: 'Dal, curd, paneer, eggs, or nuts help preserve muscle and keep hunger steady.',
    icon: HeartHandshake,
    tone: 'text-success bg-success-soft',
  },
  {
    title: 'Watch sodium in packaged foods',
    detail: 'Choosing fresh home-cooked meals over salty snacks helps manage blood pressure.',
    icon: Droplets,
    tone: 'text-warning bg-warning-soft',
  },
  {
    title: 'Pair aerobic activity with light strength work',
    detail: 'Two short resistance sessions a week support joint stability and insulin sensitivity.',
    icon: Footprints,
    tone: 'text-success bg-success-soft',
  },
];

function getDailyHealthTips(timezone: string) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    timeZone: timezone,
  }).formatToParts(new Date());
  const y = Number(parts.find((p) => p.type === 'year')?.value || 2026);
  const m = Number(parts.find((p) => p.type === 'month')?.value || 1);
  const d = Number(parts.find((p) => p.type === 'day')?.value || 1);
  const daysSinceEpoch = Math.floor(Date.UTC(y, m - 1, d) / 86400000);
  const start = (daysSinceEpoch * 4) % HEALTH_TIPS_POOL.length;
  return Array.from({ length: 4 }, (_, i) => HEALTH_TIPS_POOL[(start + i) % HEALTH_TIPS_POOL.length]);
}

function getDisplayedDoseState(dose: TodayDose): 'upcoming' | 'due_now' | DoseStatus {
  if (dose.status !== 'pending') return dose.status;
  return new Date(dose.scheduled_for).getTime() <= Date.now() ? 'due_now' : 'upcoming';
}

export function HomePage() {
  const { user, settings, refreshUser } = useAuth();
  const { openNotifSettings } = useOutletContext<LayoutContext>();
  const { showToast } = useToast();
  const navigate = useNavigate();

  const [summary, setSummary] = useState<HomeSummary | null>(null);
  const [today, setToday] = useState<TodayRemindersResponse>({ doses: [], as_needed: [] });
  const [adherence, setAdherence] = useState<AdherenceStats>({ taken: 0, due: 0, days: 7 });
  const [insights, setInsights] = useState<InsightItem[]>([]);
  const [suggestions, setSuggestions] = useState<EmergencySuggestion[]>([]);
  const [loading, setLoading] = useState(true);
  const [editorOpen, setEditorOpen] = useState(false);
  const [pushBannerDismissed, setPushBannerDismissed] = useState(false);

  const pushPermission =
    typeof window !== 'undefined' && 'Notification' in window ? Notification.permission : 'default';

  const loadAll = useCallback(async () => {
    try {
      const [s, t, a, ins, sugs] = await Promise.all([
        api.getHomeSummary(),
        api.getTodayReminders(),
        api.getAdherence(7),
        api.getInsights(),
        api.listEmergencySuggestions(),
      ]);
      setSummary(s);
      setToday(t);
      setAdherence(a);
      setInsights(ins.slice(0, 4));
      setSuggestions(sugs);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  // Refetch schedule every 60 s while visible and on window focus
  useEffect(() => {
    const refreshSchedule = () => {
      if (document.visibilityState === 'visible') {
        api.getTodayReminders().then(setToday).catch(() => {});
        api.getAdherence(7).then(setAdherence).catch(() => {});
      }
    };
    const timer = window.setInterval(refreshSchedule, 60000);
    window.addEventListener('focus', refreshSchedule);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', refreshSchedule);
    };
  }, []);

  const handleDoseAction = async (doseId: string, action: 'taken' | 'snooze' | 'skip') => {
    await api.actOnDose(doseId, action);
    const [nextToday, nextAdh] = await Promise.all([api.getTodayReminders(), api.getAdherence(7)]);
    setToday(nextToday);
    setAdherence(nextAdh);
  };

  const handleSuggestion = async (id: string, approve: boolean) => {
    if (approve) {
      await api.approveEmergencySuggestion(id);
      showToast('Added to your emergency profile.');
    } else {
      await api.dismissEmergencySuggestion(id);
      showToast('Suggestion dismissed.', 'info');
    }
    loadAll();
    refreshUser().catch(() => {});
  };

  const firstName = user?.full_name.split(' ')[0] || 'there';
  const greeting = getGreeting(settings.timezone);
  const dailyTips = getDailyHealthTips(settings.timezone);

  const onboardingSteps = [
    { key: 'document', done: user?.onboarding.document, label: 'Upload a document', to: '/records' },
    { key: 'profile', done: user?.onboarding.profile, label: 'Set up emergency profile', to: '/emergency?tab=profile' },
    { key: 'contact', done: user?.onboarding.contact, label: 'Add an emergency contact', to: '/emergency?tab=contacts' },
    { key: 'qr', done: user?.onboarding.qr, label: 'Generate QR', to: '/emergency?tab=qr' },
    { key: 'reminders', done: user?.onboarding.reminders, label: 'Turn on reminders', to: '#reminders' },
  ];
  const onboardingIncomplete = onboardingSteps.some((s) => !s.done);

  if (loading) {
    return (
      <div className="space-y-6">
        <Skeleton className="h-12 w-72" />
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <Skeleton className="h-24" />
          <Skeleton className="h-24" />
          <Skeleton className="h-24" />
        </div>
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <Skeleton className="h-72" />
          <Skeleton className="h-72" />
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-[28px] font-bold tracking-tight text-text">
            {greeting}, {firstName}!
          </h1>
          <p className="text-[14px] text-muted">
            Here’s a quick overview of your verified health records and today’s schedule.
          </p>
        </div>
        <Button onClick={() => navigate('/records')}>
          <CloudUpload className="w-4 h-4" /> Upload document
        </Button>
      </div>

      {/* Turn on reminders / push status banner */}
      {!pushBannerDismissed && pushPermission !== 'granted' && (
        <Card className="p-4 border-cyan-200 bg-primary-soft/60 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-full bg-primary text-white flex items-center justify-center shrink-0">
              <Bell className="w-4 h-4" />
            </div>
            <div>
              <p className="text-[14px] font-semibold text-text">
                {pushPermission === 'denied'
                  ? 'Notifications are blocked in your browser'
                  : 'Turn on reminders'}
              </p>
              <p className="text-[13px] text-muted">
                {pushPermission === 'denied'
                  ? 'Allow notifications in your browser site settings to receive medication reminders.'
                  : 'Get private Web Push reminders on this device when doses become due.'}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {pushPermission !== 'denied' && (
              <Button size="sm" onClick={openNotifSettings}>
                Enable notifications
              </Button>
            )}
            <Button
              size="sm"
              variant="ghost"
              onClick={() => setPushBannerDismissed(true)}
            >
              Dismiss
            </Button>
          </div>
        </Card>
      )}

      {/* Onboarding checklist when incomplete */}
      {onboardingIncomplete && (
        <Card className="p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-[16px] font-semibold text-text">Getting started with PRANA</h2>
            <span className="text-[12px] font-medium text-muted">
              {onboardingSteps.filter((s) => s.done).length} of {onboardingSteps.length} complete
            </span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
            {onboardingSteps.map((step) => (
              <button
                key={step.key}
                type="button"
                onClick={() => (step.to === '#reminders' ? openNotifSettings() : navigate(step.to))}
                className={`flex items-center gap-2 rounded-xl border p-3 text-left text-[13px] font-medium cursor-pointer transition-colors ${
                  step.done
                    ? 'bg-success-soft/70 border-green-200 text-success'
                    : 'bg-surface border-border hover:border-primary text-text'
                }`}
              >
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>{step.label}</span>
              </button>
            ))}
          </div>
        </Card>
      )}

      {/* 3 Stat Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <Card className="p-5 flex items-center gap-4">
          <div className="w-11 h-11 rounded-full bg-primary-soft text-primary flex items-center justify-center shrink-0">
            <FileText className="w-5 h-5" />
          </div>
          <div>
            <p className="text-[26px] font-bold leading-tight text-text">
              {summary?.counts.documents ?? 0}
            </p>
            <p className="text-[13px] text-muted">Documents Uploaded</p>
          </div>
        </Card>

        <Card className="p-5 flex items-center gap-4">
          <div className="w-11 h-11 rounded-full bg-success-soft text-success flex items-center justify-center shrink-0">
            <CheckCircle2 className="w-5 h-5" />
          </div>
          <div>
            <p className="text-[26px] font-bold leading-tight text-text">
              {summary?.counts.confirmed_records ?? 0}
            </p>
            <p className="text-[13px] text-muted">Confirmed Records</p>
          </div>
        </Card>

        <button
          type="button"
          onClick={() => navigate('/records?tab=documents')}
          className="text-left cursor-pointer"
        >
          <Card
            className={`p-5 flex items-center gap-4 transition-colors ${
              (summary?.counts.needs_review ?? 0) > 0
                ? 'border-amber-300 bg-warning-soft/40 hover:bg-warning-soft/70'
                : 'hover:border-slate-300'
            }`}
          >
            <div
              className={`w-11 h-11 rounded-full flex items-center justify-center shrink-0 ${
                (summary?.counts.needs_review ?? 0) > 0
                  ? 'bg-warning-soft text-warning'
                  : 'bg-slate-100 text-muted'
              }`}
            >
              <AlertCircle className="w-5 h-5" />
            </div>
            <div>
              <p className="text-[26px] font-bold leading-tight text-text">
                {summary?.counts.needs_review ?? 0}
              </p>
              <p className="text-[13px] text-muted">Needs Review</p>
            </div>
          </Card>
        </button>
      </div>

      {/* Main 2-column grid: Medication Schedule + Health Facts & Lifestyle Tips */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Medication Schedule */}
        <Card className="p-5 flex flex-col justify-between space-y-4">
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Pill className="w-5 h-5 text-primary" />
                <h2 className="text-[17px] font-semibold text-text">Medication Schedule</h2>
              </div>
              <button
                type="button"
                onClick={() => setEditorOpen(true)}
                className="text-[13px] font-medium text-primary hover:underline cursor-pointer"
              >
                Edit schedule →
              </button>
            </div>

            {today.doses.length === 0 ? (
              <div className="rounded-xl border border-dashed border-border p-6 text-center space-y-2">
                <p className="text-[14px] text-muted">
                  No reminders yet. Confirm a prescription or add a medicine.
                </p>
                <Button size="sm" variant="secondary" onClick={() => setEditorOpen(true)}>
                  Add medicine
                </Button>
              </div>
            ) : (
              <div className="divide-y divide-border">
                {today.doses.map((dose) => {
                  const state = getDisplayedDoseState(dose);
                  return (
                    <div key={dose.dose_id} className="py-3 flex flex-wrap items-center justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-[12px] font-medium text-muted">{dose.label}</p>
                        <p className="text-[15px] font-semibold text-text">
                          {dose.drug_name}{' '}
                          <span className="font-normal text-muted">{dose.dose_text}</span>
                        </p>
                      </div>

                      <div className="flex items-center gap-2">
                        {state === 'due_now' && <Badge tone="warning">Due now</Badge>}
                        {state === 'upcoming' && <Badge tone="neutral">Upcoming</Badge>}
                        {state === 'taken' && (
                          <Badge tone="success">
                            <Check className="w-3 h-3" /> Taken
                          </Badge>
                        )}
                        {state === 'skipped' && <Badge tone="neutral">Skipped</Badge>}
                        {state === 'missed' && <Badge tone="danger">Missed</Badge>}
                        {state === 'snoozed' && (
                          <Badge tone="primary">
                            <Clock className="w-3 h-3" /> Snoozed
                          </Badge>
                        )}

                        {(state === 'due_now' || state === 'snoozed' || state === 'missed') && (
                          <div className="flex items-center gap-1">
                            <Button
                              size="sm"
                              onClick={() => handleDoseAction(dose.dose_id, 'taken')}
                            >
                              Taken
                            </Button>
                            {state !== 'missed' && (
                              <Button
                                size="sm"
                                variant="secondary"
                                onClick={() => handleDoseAction(dose.dose_id, 'snooze')}
                              >
                                Snooze
                              </Button>
                            )}
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() => handleDoseAction(dose.dose_id, 'skip')}
                            >
                              Skip
                            </Button>
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {today.as_needed.length > 0 && (
              <div className="rounded-xl bg-slate-50 border border-border p-3">
                <p className="text-[12px] font-semibold text-muted uppercase tracking-wide mb-1.5">
                  As needed
                </p>
                <div className="flex flex-wrap gap-2">
                  {today.as_needed.map((item) => (
                    <span
                      key={item.plan_id}
                      className="inline-flex items-center rounded-full bg-surface border border-border px-3 py-1 text-[13px] text-text"
                    >
                      {item.drug_name} · {item.dose_text}
                    </span>
                  ))}
                </div>
              </div>
            )}
          </div>

          <div className="flex items-center justify-between pt-3 border-t border-border text-[13px] text-muted">
            <span>
              This week: <strong className="text-text">{adherence.taken}</strong> of{' '}
              <strong className="text-text">{adherence.due}</strong> doses taken
            </span>
            <button
              type="button"
              onClick={() => setEditorOpen(true)}
              className="text-primary font-medium hover:underline cursor-pointer"
            >
              Edit schedule
            </button>
          </div>
        </Card>

        {/* Health Facts & Healthy Lifestyle Tips (rotates automatically every day) */}
        <Card className="p-5 flex flex-col justify-between space-y-4">
          <div className="space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <HeartHandshake className="w-5 h-5 text-primary" />
                <div>
                  <h2 className="text-[17px] font-semibold text-text">Health Facts &amp; Lifestyle Tips</h2>
                  <p className="text-[11px] text-muted">Refreshed daily</p>
                </div>
              </div>
              <Link to="/labs" className="text-[13px] font-medium text-primary hover:underline">
                View lab trends →
              </Link>
            </div>

            <div className="space-y-2.5">
              {dailyTips.map((tip) => {
                const Icon = tip.icon;
                return (
                  <div
                    key={tip.title}
                    className="rounded-xl border border-border bg-slate-50/70 p-3 flex items-start gap-3"
                  >
                    <div className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 ${tip.tone}`}>
                      <Icon className="w-4 h-4" />
                    </div>
                    <div>
                      <p className="text-[14px] font-semibold text-text">{tip.title}</p>
                      <p className="text-[13px] text-muted mt-0.5 leading-snug">{tip.detail}</p>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="rounded-lg bg-primary-soft/60 border border-cyan-100 px-3 py-2 text-[13px] text-text">
            Consistent small daily habits make annual lab trends easier to interpret with your doctor.
          </div>
        </Card>
      </div>

      {/* Suggested emergency profile updates (only when pending) */}
      {suggestions.length > 0 && (
        <Card className="p-5 border-amber-200 bg-warning-soft/35 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-[16px] font-semibold text-text">
              {suggestions.length} suggested update{suggestions.length > 1 ? 's' : ''} for your emergency profile
            </h2>
            <Link to="/emergency?tab=profile" className="text-[13px] font-medium text-primary hover:underline">
              Open Emergency QR
            </Link>
          </div>
          <div className="space-y-2">
            {suggestions.map((sug) => (
              <div
                key={sug.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-surface border border-border p-3"
              >
                <p className="text-[14px] text-text">{sug.reason}</p>
                <div className="flex items-center gap-2">
                  <Button size="sm" onClick={() => handleSuggestion(sug.id, true)}>
                    <Check className="w-3.5 h-3.5" /> Add
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => handleSuggestion(sug.id, false)}>
                    <X className="w-3.5 h-3.5" /> Dismiss
                  </Button>
                </div>
              </div>
            ))}
          </div>
        </Card>
      )}

      {/* Bottom grid: Quick Insights + Health Overview + Emergency Readiness */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <Card className="p-5 space-y-3 lg:col-span-1">
          <div className="flex items-center gap-2">
            <Sparkles className="w-5 h-5 text-primary" />
            <h2 className="text-[16px] font-semibold text-text">Quick Insights</h2>
          </div>
          {insights.length === 0 ? (
            <p className="text-[13px] text-muted">No insights yet. Confirm records or lab reports to see observations.</p>
          ) : (
            <div className="space-y-2">
              {insights.map((ins) => (
                <Link
                  key={ins.id}
                  to={ins.link}
                  className="flex items-center justify-between gap-2 rounded-lg p-2.5 bg-slate-50 hover:bg-primary-soft/50 transition-colors text-[13px]"
                >
                  <div className="flex items-start gap-2">
                    <span
                      className={`mt-1 w-2 h-2 rounded-full shrink-0 ${
                        ins.severity === 'attention' ? 'bg-warning' : 'bg-success'
                      }`}
                    />
                    <span className="text-text">{ins.text}</span>
                  </div>
                  <ChevronRight className="w-4 h-4 text-muted shrink-0" />
                </Link>
              ))}
            </div>
          )}
        </Card>

        <Card className="p-5 space-y-4">
          <div className="flex items-center gap-2">
            <BarChart3 className="w-5 h-5 text-primary" />
            <h2 className="text-[16px] font-semibold text-text">Health Overview</h2>
          </div>
          <div className="grid grid-cols-3 gap-3 text-center">
            <div className="rounded-xl bg-success-soft/60 p-3">
              <p className="text-[22px] font-bold text-success">{summary?.lab_overview.within_range ?? 0}</p>
              <p className="text-[12px] text-muted">Within range</p>
            </div>
            <div className="rounded-xl bg-warning-soft/70 p-3">
              <p className="text-[22px] font-bold text-warning">{summary?.lab_overview.out_of_range ?? 0}</p>
              <p className="text-[12px] text-muted">Out of range</p>
            </div>
            <div className="rounded-xl bg-primary-soft/70 p-3">
              <p className="text-[22px] font-bold text-primary">{summary?.lab_overview.tests_with_history ?? 0}</p>
              <p className="text-[12px] text-muted">With history</p>
            </div>
          </div>
        </Card>

        <Card className="p-5 space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <ShieldPlus className="w-5 h-5 text-primary" />
              <h2 className="text-[16px] font-semibold text-text">Emergency readiness</h2>
            </div>
            <Link to="/emergency" className="text-[13px] font-medium text-primary hover:underline">
              Manage
            </Link>
          </div>
          <div className="flex items-center gap-4">
            <div className="relative w-16 h-16 shrink-0">
              <svg viewBox="0 0 36 36" className="w-16 h-16 -rotate-90">
                <circle cx="18" cy="18" r="15.5" fill="none" stroke="var(--prana-border)" strokeWidth="3.5" />
                <circle
                  cx="18"
                  cy="18"
                  r="15.5"
                  fill="none"
                  stroke="var(--prana-primary)"
                  strokeWidth="3.5"
                  strokeDasharray={`${((summary?.readiness.done ?? 0) / (summary?.readiness.total || 4)) * 97.4} 97.4`}
                  strokeLinecap="round"
                />
              </svg>
              <span className="absolute inset-0 flex items-center justify-center text-[13px] font-bold text-text">
                {summary?.readiness.done ?? 0}/{summary?.readiness.total ?? 4}
              </span>
            </div>
            <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-[12px]">
              <span className={summary?.readiness.profile ? 'text-success font-medium' : 'text-muted'}>
                {summary?.readiness.profile ? '✓' : '○'} Profile
              </span>
              <span className={summary?.readiness.contact ? 'text-success font-medium' : 'text-muted'}>
                {summary?.readiness.contact ? '✓' : '○'} Contact
              </span>
              <span className={summary?.readiness.qr ? 'text-success font-medium' : 'text-muted'}>
                {summary?.readiness.qr ? '✓' : '○'} QR active
              </span>
              <span className={summary?.readiness.medications ? 'text-success font-medium' : 'text-muted'}>
                {summary?.readiness.medications ? '✓' : '○'} Medications
              </span>
            </div>
          </div>
        </Card>
      </div>

      <ReminderEditorModal open={editorOpen} onClose={() => setEditorOpen(false)} onSaved={loadAll} />
    </div>
  );
}
