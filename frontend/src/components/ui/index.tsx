import React, { useState } from 'react';
import { AlertCircle, CheckCircle2, Clock, X, XCircle } from 'lucide-react';

export function Card({
  children,
  className = '',
  ...props
}: React.HTMLAttributes<HTMLDivElement> & {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      {...props}
      className={`bg-surface rounded-xl border border-border shadow-[0_1px_2px_rgba(15,23,42,0.04)] ${className}`}
    >
      {children}
    </div>
  );
}

type ButtonVariant = 'primary' | 'secondary' | 'danger' | 'navy' | 'ghost';

export function Button({
  variant = 'primary',
  size = 'md',
  className = '',
  children,
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: ButtonVariant;
  size?: 'sm' | 'md' | 'lg';
}) {
  const variants: Record<ButtonVariant, string> = {
    primary: 'bg-primary text-white hover:bg-primary-dark disabled:opacity-50',
    secondary: 'bg-surface text-text border border-border hover:bg-slate-50 disabled:opacity-50',
    danger: 'bg-danger text-white hover:bg-red-800 disabled:opacity-50',
    navy: 'bg-navy text-white hover:bg-slate-800 disabled:opacity-50',
    ghost: 'bg-transparent text-muted hover:text-text hover:bg-slate-100 disabled:opacity-50',
  };
  const sizes = {
    sm: 'px-3 py-1.5 text-[13px] min-h-[36px]',
    md: 'px-4 py-2 text-[14px] min-h-[44px]',
    lg: 'px-5 py-2.5 text-[15px] min-h-[48px]',
  };
  return (
    <button
      {...props}
      className={`inline-flex items-center justify-center gap-2 rounded-lg font-medium transition-colors cursor-pointer disabled:cursor-not-allowed ${variants[variant]} ${sizes[size]} ${className}`}
    >
      {children}
    </button>
  );
}

export function Input({
  label,
  error,
  hint,
  className = '',
  ...props
}: React.InputHTMLAttributes<HTMLInputElement> & {
  label?: string;
  error?: string;
  hint?: string;
}) {
  return (
    <label className="block space-y-1.5">
      {label && <span className="block text-[13px] font-medium text-text">{label}</span>}
      <input
        {...props}
        className={`w-full rounded-lg border px-3 py-2 text-[14px] min-h-[44px] bg-surface text-text placeholder:text-slate-400 transition-colors ${
          error ? 'border-danger bg-danger-soft/40' : 'border-border focus:border-primary'
        } ${className}`}
      />
      {error && <span className="block text-[12px] text-danger">{error}</span>}
      {!error && hint && <span className="block text-[12px] text-muted">{hint}</span>}
    </label>
  );
}

export function Select({
  label,
  error,
  children,
  className = '',
  ...props
}: React.SelectHTMLAttributes<HTMLSelectElement> & {
  label?: string;
  error?: string;
}) {
  return (
    <label className="block space-y-1.5">
      {label && <span className="block text-[13px] font-medium text-text">{label}</span>}
      <select
        {...props}
        className={`w-full rounded-lg border px-3 py-2 text-[14px] min-h-[44px] bg-surface text-text border-border focus:border-primary ${className}`}
      >
        {children}
      </select>
      {error && <span className="block text-[12px] text-danger">{error}</span>}
    </label>
  );
}

export function Badge({
  tone = 'neutral',
  children,
  className = '',
}: {
  tone?: 'neutral' | 'primary' | 'success' | 'warning' | 'danger';
  children: React.ReactNode;
  className?: string;
}) {
  const tones = {
    neutral: 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700',
    primary: 'bg-primary-soft text-cyan-800 dark:text-cyan-200 border-cyan-200',
    success: 'bg-success-soft text-success border-green-200',
    warning: 'bg-warning-soft text-warning border-amber-200',
    danger: 'bg-danger-soft text-danger border-red-200',
  };
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[12px] font-medium ${tones[tone]} ${className}`}
    >
      {children}
    </span>
  );
}

export function StatusBadge({
  status,
}: {
  status:
    | 'processing'
    | 'needs_review'
    | 'confirmed'
    | 'failed'
    | 'normal'
    | 'low'
    | 'high'
    | 'critical'
    | 'unknown'
    | 'active'
    | 'expired'
    | 'revoked'
    | 'success'
    | 'denied'
    | 'error';
}) {
  switch (status) {
    case 'confirmed':
    case 'normal':
    case 'active':
    case 'success':
      return (
        <Badge tone="success">
          <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
          <span className="capitalize">{status.replace('_', ' ')}</span>
        </Badge>
      );
    case 'needs_review':
    case 'high':
    case 'low':
      return (
        <Badge tone="warning">
          <AlertCircle className="w-3.5 h-3.5" aria-hidden="true" />
          <span className="capitalize">
            {status === 'needs_review' ? 'Needs review' : status}
          </span>
        </Badge>
      );
    case 'failed':
    case 'critical':
    case 'revoked':
    case 'denied':
    case 'error':
      return (
        <Badge tone="danger">
          <XCircle className="w-3.5 h-3.5" aria-hidden="true" />
          <span className="capitalize">{status}</span>
        </Badge>
      );
    case 'processing':
      return (
        <Badge tone="primary">
          <Clock className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
          <span>Processing</span>
        </Badge>
      );
    default:
      return (
        <Badge tone="neutral">
          <span className="capitalize">{status}</span>
        </Badge>
      );
  }
}

export function Tabs({
  tabs,
  active,
  onChange,
}: {
  tabs: Array<{ id: string; label: string; count?: number }>;
  active: string;
  onChange: (id: string) => void;
}) {
  return (
    <div className="flex items-center gap-2 border-b border-border" role="tablist">
      {tabs.map((t) => {
        const isActive = t.id === active;
        return (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={isActive}
            onClick={() => onChange(t.id)}
            className={`px-4 py-2.5 text-[14px] font-medium border-b-2 transition-colors cursor-pointer min-h-[44px] flex items-center gap-2 ${
              isActive
                ? 'border-primary text-primary'
                : 'border-transparent text-muted hover:text-text'
            }`}
          >
            {t.label}
            {t.count !== undefined && (
              <span
                className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                  isActive ? 'bg-primary-soft text-primary' : 'bg-slate-100 text-muted'
                }`}
              >
                {t.count}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

export function Modal({
  open,
  onClose,
  title,
  maxWidth = 'max-w-lg',
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  maxWidth?: string;
  children: React.ReactNode;
}) {
  if (!open) return null;
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      <div
        className={`w-full ${maxWidth} max-h-[90vh] flex flex-col rounded-xl bg-surface border border-border shadow-xl`}
      >
        <div className="flex items-center justify-between px-5 py-4 border-b border-border">
          <h2 className="text-[18px] font-semibold text-text">{title}</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close dialog"
            className="rounded-lg p-2 text-muted hover:text-text hover:bg-slate-100 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>
        <div className="overflow-y-auto p-5">{children}</div>
      </div>
    </div>
  );
}

export function BottomSheet({
  open,
  onClose,
  title,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: React.ReactNode;
}) {
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/45" role="dialog" aria-modal="true" aria-label={title}>
      <div className="w-full max-w-[480px] rounded-t-2xl bg-surface border-t border-border shadow-2xl max-h-[85vh] flex flex-col">
        <div className="flex flex-col items-center pt-2.5 pb-2 px-4 border-b border-border">
          <div className="w-10 h-1 rounded-full bg-slate-300 mb-2" />
          <div className="w-full flex items-center justify-between">
            <h3 className="text-[16px] font-semibold text-text">{title}</h3>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close sheet"
              className="rounded-lg p-1.5 text-muted hover:text-text hover:bg-slate-100 cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>
        <div className="overflow-y-auto p-4">{children}</div>
      </div>
    </div>
  );
}

export function ConfirmDialog({
  open,
  onClose,
  onConfirm,
  title,
  description,
  confirmLabel = 'Confirm',
  danger = false,
  loading = false,
}: {
  open: boolean;
  onClose: () => void;
  onConfirm: () => void;
  title: string;
  description: string;
  confirmLabel?: string;
  danger?: boolean;
  loading?: boolean;
}) {
  return (
    <Modal open={open} onClose={onClose} title={title} maxWidth="max-w-md">
      <p className="text-[14px] text-muted mb-5">{description}</p>
      <div className="flex justify-end gap-3">
        <Button variant="secondary" onClick={onClose} disabled={loading}>
          Cancel
        </Button>
        <Button variant={danger ? 'danger' : 'primary'} onClick={onConfirm} disabled={loading}>
          {loading ? 'Working…' : confirmLabel}
        </Button>
      </div>
    </Modal>
  );
}

export function Skeleton({ className = 'h-5 w-full' }: { className?: string }) {
  return <div className={`animate-pulse rounded-lg bg-slate-200 ${className}`} />;
}

export function EmptyState({
  icon,
  title,
  description,
  action,
}: {
  icon: React.ReactNode;
  title: string;
  description: string;
  action?: React.ReactNode;
}) {
  return (
    <Card className="p-10 text-center flex flex-col items-center justify-center">
      <div className="w-12 h-12 rounded-full bg-primary-soft text-primary flex items-center justify-center mb-4">
        {icon}
      </div>
      <h3 className="text-[16px] font-semibold text-text mb-1">{title}</h3>
      <p className="text-[14px] text-muted max-w-md mb-5">{description}</p>
      {action}
    </Card>
  );
}

export function ChipInput({
  label,
  values,
  onChange,
  placeholder = 'Type and press Enter',
  maxItems = 20,
  suggestions = [],
}: {
  label: string;
  values: string[];
  onChange: (next: string[]) => void;
  placeholder?: string;
  maxItems?: number;
  suggestions?: string[];
}) {
  const [draft, setDraft] = useState('');

  const addValue = (raw: string) => {
    const trimmed = raw.trim().slice(0, 60);
    if (!trimmed) return;
    if (values.length >= maxItems) return;
    if (!values.some((v) => v.toLowerCase() === trimmed.toLowerCase())) {
      onChange([...values, trimmed]);
    }
    setDraft('');
  };

  return (
    <div className="space-y-1.5">
      <span className="block text-[13px] font-medium text-text">{label}</span>
      <div className="rounded-lg border border-border bg-surface p-2 flex flex-wrap gap-1.5 min-h-[44px]">
        {values.map((v) => (
          <span
            key={v}
            className="inline-flex items-center gap-1 rounded-full bg-primary-soft text-primary px-2.5 py-1 text-[13px] font-medium"
          >
            {v}
            <button
              type="button"
              onClick={() => onChange(values.filter((item) => item !== v))}
              aria-label={`Remove ${v}`}
              className="hover:text-primary-dark cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </span>
        ))}
        <input
          type="text"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ',') {
              e.preventDefault();
              addValue(draft);
            }
          }}
          placeholder={values.length >= maxItems ? `Max ${maxItems} items` : placeholder}
          disabled={values.length >= maxItems}
          className="flex-1 min-w-[140px] px-1.5 py-1 text-[14px] bg-transparent outline-none"
        />
      </div>
      {suggestions.length > 0 && draft.trim().length > 0 && (
        <div className="flex flex-wrap gap-1.5 pt-1">
          {suggestions
            .filter(
              (s) =>
                s.toLowerCase().includes(draft.toLowerCase()) &&
                !values.some((v) => v.toLowerCase() === s.toLowerCase())
            )
            .slice(0, 5)
            .map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => addValue(s)}
                className="text-[12px] px-2.5 py-1 rounded-full bg-slate-100 hover:bg-primary-soft hover:text-primary text-text cursor-pointer"
              >
                + {s}
              </button>
            ))}
        </div>
      )}
    </div>
  );
}
