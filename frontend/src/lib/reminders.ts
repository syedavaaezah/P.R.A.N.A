import type { MealTimes, ReminderTime } from '../api/types';
import { formatTime } from './format';

export const DEFAULT_MEAL_TIMES: MealTimes = {
  breakfast: '08:00',
  lunch: '13:00',
  dinner: '20:00',
  bedtime: '22:00',
};

function parseHm(hm: string): number {
  const [h, m] = hm.split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
}

function toHm(totalMinutes: number): string {
  const normalized = ((totalMinutes % 1440) + 1440) % 1440;
  const h = Math.floor(normalized / 60);
  const m = normalized % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function resolveReminderTime(time: ReminderTime, mealTimes: MealTimes): string {
  if (time.anchor === 'custom') {
    return time.custom_time || '09:00';
  }
  const base = parseHm(mealTimes[time.anchor] || DEFAULT_MEAL_TIMES[time.anchor]);
  if (time.relation === 'at' || time.anchor === 'bedtime') {
    return toHm(base);
  }
  const delta = time.relation === 'before' ? -time.offset_minutes : time.offset_minutes;
  return toHm(base + delta);
}

export function formatReminderLabel(time: ReminderTime, mealTimes: MealTimes): string {
  const clock = formatTime(resolveReminderTime(time, mealTimes));
  if (time.anchor === 'custom') {
    return `Custom · ${clock}`;
  }
  const anchorTitle = time.anchor.charAt(0).toUpperCase() + time.anchor.slice(1);
  if (time.relation === 'at' || time.anchor === 'bedtime') {
    return `At ${anchorTitle} · ${clock}`;
  }
  const rel = time.relation === 'before' ? 'Before' : 'After';
  return `${rel} ${anchorTitle} · ${clock}`;
}

export const DAY_LABELS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

export function formatDaysSummary(days: number[] | null): string {
  if (!days || days.length === 0 || days.length === 7) return 'Every day';
  return days.map((d) => DAY_LABELS[d] ?? '').filter(Boolean).join(', ');
}
