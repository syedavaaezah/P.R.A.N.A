export function formatDate(iso: string | null | undefined, timezone = 'Asia/Kolkata'): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    timeZone: timezone,
  }).format(date);
}

export function formatDateTime(iso: string | null | undefined, timezone = 'Asia/Kolkata'): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
    timeZone: timezone,
  }).format(date);
}

export function formatTime(isoOrHm: string | null | undefined, timezone = 'Asia/Kolkata'): string {
  if (!isoOrHm) return '—';
  if (/^\d{2}:\d{2}$/.test(isoOrHm)) {
    const [hStr, mStr] = isoOrHm.split(':');
    const h = Number(hStr);
    const suffix = h >= 12 ? 'PM' : 'AM';
    const hour12 = h % 12 || 12;
    return `${hour12}:${mStr} ${suffix}`;
  }
  const date = new Date(isoOrHm);
  if (Number.isNaN(date.getTime())) return isoOrHm;
  return new Intl.DateTimeFormat('en-IN', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
    timeZone: timezone,
  }).format(date);
}

export function getGreeting(timezone = 'Asia/Kolkata'): string {
  const hourStr = new Intl.DateTimeFormat('en-US', {
    hour: 'numeric',
    hour12: false,
    timeZone: timezone,
  }).format(new Date());
  const hour = Number(hourStr);
  if (hour < 12) return 'Good morning';
  if (hour < 17) return 'Good afternoon';
  return 'Good evening';
}

export function getPasswordStrength(password: string): {
  score: 0 | 1 | 2 | 3 | 4;
  label: string;
} {
  if (!password) return { score: 0, label: 'Enter a password' };
  let points = 0;
  if (password.length >= 10) points++;
  if (password.length >= 14) points++;
  if (/[A-Z]/.test(password) && /[a-z]/.test(password)) points++;
  if (/\d/.test(password) && /[^A-Za-z0-9]/.test(password)) points++;
  const score = Math.min(4, Math.max(1, points)) as 1 | 2 | 3 | 4;
  const labels = {
    1: 'Too weak (min 10 chars)',
    2: 'Fair',
    3: 'Good',
    4: 'Strong',
  };
  return { score, label: labels[score] };
}
