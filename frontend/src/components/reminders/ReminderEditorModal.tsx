import { useEffect, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import type { ReminderAnchor, ReminderPlan, ReminderPlanInput, ReminderRelation, ReminderTime } from '../../api/types';
import { Button, Input, Modal, Select } from '../ui';
import { api } from '../../api/client';
import { useAuth } from '../../lib/authContext';
import { DAY_LABELS, resolveReminderTime } from '../../lib/reminders';
import { formatTime } from '../../lib/format';
import { useToast } from '../ui/ToastContext';

interface EditablePlan extends ReminderPlanInput {
  id?: string;
  active: boolean;
  isNew?: boolean;
}

const EMPTY_TIME: ReminderTime = {
  anchor: 'breakfast',
  relation: 'after',
  offset_minutes: 30,
  custom_time: null,
  days_of_week: null,
  enabled: true,
};

export function ReminderEditorModal({
  open,
  onClose,
  initialDefaults,
  title = 'Medication reminders',
  fromHandwriting = false,
  onSaved,
}: {
  open: boolean;
  onClose: () => void;
  initialDefaults?: ReminderPlanInput[];
  title?: string;
  fromHandwriting?: boolean;
  onSaved?: () => void;
}) {
  const { settings } = useAuth();
  const { showToast } = useToast();
  const [plans, setPlans] = useState<EditablePlan[]>([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    if (initialDefaults && initialDefaults.length > 0) {
      setPlans(
        initialDefaults.map((d) => ({
          ...d,
          active: true,
          isNew: true,
        }))
      );
      return;
    }
    setLoading(true);
    api
      .listReminderPlans()
      .then((list: ReminderPlan[]) => {
        setPlans(
          list.map((p) => ({
            ...p,
            isNew: false,
          }))
        );
      })
      .finally(() => setLoading(false));
  }, [open, initialDefaults]);

  const addMedicine = () => {
    setPlans((prev) => [
      ...prev,
      {
        drug_name: '',
        dose_text: '',
        start_date: new Date().toISOString().slice(0, 10),
        end_date: null,
        as_needed: false,
        active: true,
        isNew: true,
        times: [{ ...EMPTY_TIME }],
      },
    ]);
  };

  const updatePlan = (idx: number, patch: Partial<EditablePlan>) => {
    setPlans((prev) => prev.map((p, i) => (i === idx ? { ...p, ...patch } : p)));
  };

  const updateTime = (planIdx: number, timeIdx: number, patch: Partial<ReminderTime>) => {
    setPlans((prev) =>
      prev.map((p, i) => {
        if (i !== planIdx) return p;
        const times = p.times.map((t, j) => (j === timeIdx ? { ...t, ...patch } : t));
        return { ...p, times };
      })
    );
  };

  const addTimeRow = (planIdx: number) => {
    setPlans((prev) =>
      prev.map((p, i) =>
        i === planIdx ? { ...p, times: [...p.times, { ...EMPTY_TIME }] } : p
      )
    );
  };

  const removeTimeRow = (planIdx: number, timeIdx: number) => {
    setPlans((prev) =>
      prev.map((p, i) =>
        i === planIdx ? { ...p, times: p.times.filter((_, j) => j !== timeIdx) } : p
      )
    );
  };

  const toggleDay = (planIdx: number, timeIdx: number, day: number) => {
    const t = plans[planIdx].times[timeIdx];
    const current = t.days_of_week ?? [0, 1, 2, 3, 4, 5, 6];
    const exists = current.includes(day);
    const next = exists ? current.filter((d) => d !== day) : [...current, day].sort();
    updateTime(planIdx, timeIdx, {
      days_of_week: next.length === 7 ? null : next,
    });
  };

  const handleSave = async () => {
    const valid = plans.filter((p) => p.drug_name.trim().length > 0);
    setSaving(true);
    try {
      const toCreate = valid.filter((p) => p.isNew && p.active);
      const toUpdate = valid.filter((p) => !p.isNew && p.id && p.active);
      const toStop = valid.filter((p) => !p.isNew && p.id && !p.active);

      if (toCreate.length > 0) {
        await api.createReminderPlans(
          toCreate.map(({ id: _id, active: _a, isNew: _n, ...input }) => input)
        );
      }
      for (const p of toUpdate) {
        if (p.id) {
          const { id: _id, active: _a, isNew: _n, ...input } = p;
          await api.updateReminderPlan(p.id, input);
        }
      }
      for (const p of toStop) {
        if (p.id) await api.deleteReminderPlan(p.id);
      }

      showToast('Medication reminders saved.');
      onSaved?.();
      onClose();
    } catch {
      showToast('Could not save reminders.', 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal open={open} onClose={onClose} title={title} maxWidth="max-w-3xl">
      <div className="space-y-4">
        {fromHandwriting && (
          <div className="rounded-xl bg-warning-soft border border-amber-200 px-3.5 py-2.5 text-[13px] font-medium text-warning">
            This came from handwriting. Please check the doses.
          </div>
        )}
        <p className="text-[13px] text-muted">
          Times follow your meal times, set in Notification settings.
        </p>

        {loading ? (
          <p className="text-[14px] text-muted py-8 text-center">Loading schedule…</p>
        ) : plans.length === 0 ? (
          <div className="rounded-xl border border-dashed border-border p-6 text-center space-y-3">
            <p className="text-[14px] text-muted">No medicines in your reminder schedule yet.</p>
            <Button size="sm" onClick={addMedicine}>
              <Plus className="w-4 h-4" /> Add medicine
            </Button>
          </div>
        ) : (
          <div className="space-y-4">
            {plans.map((plan, pIdx) => (
              <div
                key={plan.id || `new-${pIdx}`}
                className={`rounded-xl border p-4 space-y-3 ${
                  plan.active ? 'border-border bg-slate-50/60' : 'border-border bg-slate-100 opacity-65'
                }`}
              >
                <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
                  <div className="sm:col-span-4">
                    <Input
                      label="Medicine name"
                      value={plan.drug_name}
                      onChange={(e) => updatePlan(pIdx, { drug_name: e.target.value })}
                      placeholder="e.g. Metformin"
                    />
                  </div>
                  <div className="sm:col-span-3">
                    <Input
                      label="Dose"
                      value={plan.dose_text}
                      onChange={(e) => updatePlan(pIdx, { dose_text: e.target.value })}
                      placeholder="e.g. 500 mg"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <Input
                      label="Start"
                      type="date"
                      value={plan.start_date}
                      onChange={(e) => updatePlan(pIdx, { start_date: e.target.value })}
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <Input
                      label="End (optional)"
                      type="date"
                      value={plan.end_date || ''}
                      onChange={(e) => updatePlan(pIdx, { end_date: e.target.value || null })}
                    />
                  </div>
                  <div className="sm:col-span-1 flex justify-end pb-2">
                    <label className="flex items-center gap-1.5 text-[12px] font-medium cursor-pointer">
                      <input
                        type="checkbox"
                        checked={plan.active}
                        onChange={(e) => updatePlan(pIdx, { active: e.target.checked })}
                        className="h-4 w-4 accent-primary"
                      />
                      Active
                    </label>
                  </div>
                </div>

                <label className="inline-flex items-center gap-2 text-[13px] text-text cursor-pointer">
                  <input
                    type="checkbox"
                    checked={plan.as_needed}
                    onChange={(e) => updatePlan(pIdx, { as_needed: e.target.checked })}
                    className="h-4 w-4 accent-primary"
                  />
                  As needed (SOS / PRN — listed without scheduled reminders)
                </label>

                {!plan.as_needed && (
                  <div className="space-y-2.5 pt-2 border-t border-border">
                    {plan.times.length === 0 && (
                      <p className="text-[13px] text-warning">Add dose times below to schedule this medicine.</p>
                    )}
                    {plan.times.map((t, tIdx) => {
                      const resolved = formatTime(resolveReminderTime(t, settings.meal_times));
                      const hideOffset = t.relation === 'at' || t.anchor === 'bedtime' || t.anchor === 'custom';
                      return (
                        <div key={t.id || tIdx} className="rounded-lg bg-surface border border-border p-3 space-y-2">
                          <div className="flex flex-wrap items-center gap-2">
                            {t.anchor !== 'custom' && (
                              <Select
                                value={t.relation}
                                onChange={(e) =>
                                  updateTime(pIdx, tIdx, { relation: e.target.value as ReminderRelation })
                                }
                                className="!min-h-[38px] !py-1 w-28"
                              >
                                <option value="before">Before</option>
                                <option value="at">At</option>
                                <option value="after">After</option>
                              </Select>
                            )}
                            <Select
                              value={t.anchor}
                              onChange={(e) =>
                                updateTime(pIdx, tIdx, { anchor: e.target.value as ReminderAnchor })
                              }
                              className="!min-h-[38px] !py-1 w-36"
                            >
                              <option value="breakfast">Breakfast</option>
                              <option value="lunch">Lunch</option>
                              <option value="dinner">Dinner</option>
                              <option value="bedtime">Bedtime</option>
                              <option value="custom">Custom time</option>
                            </Select>
                            {!hideOffset && (
                              <div className="flex items-center gap-1.5">
                                <input
                                  type="number"
                                  min={0}
                                  max={120}
                                  step={5}
                                  value={t.offset_minutes}
                                  onChange={(e) =>
                                    updateTime(pIdx, tIdx, {
                                      offset_minutes: Math.max(0, Math.min(120, Number(e.target.value))),
                                    })
                                  }
                                  className="w-16 rounded-lg border border-border px-2 py-1 text-[13px] min-h-[38px]"
                                />
                                <span className="text-[12px] text-muted">min</span>
                              </div>
                            )}
                            {t.anchor === 'custom' && (
                              <input
                                type="time"
                                value={t.custom_time || '09:00'}
                                onChange={(e) => updateTime(pIdx, tIdx, { custom_time: e.target.value })}
                                className="rounded-lg border border-border px-2 py-1 text-[13px] min-h-[38px]"
                              />
                            )}
                            <span className="text-[13px] font-semibold text-primary ml-auto">
                              → {resolved}
                            </span>
                            <button
                              type="button"
                              onClick={() => removeTimeRow(pIdx, tIdx)}
                              aria-label="Remove dose time"
                              className="p-2 rounded-lg text-muted hover:text-danger hover:bg-danger-soft cursor-pointer"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
                          <div className="flex flex-wrap items-center gap-1">
                            <span className="text-[12px] text-muted mr-1">Days:</span>
                            {DAY_LABELS.map((lbl, dIdx) => {
                              const activeDay = !t.days_of_week || t.days_of_week.includes(dIdx);
                              return (
                                <button
                                  key={lbl}
                                  type="button"
                                  onClick={() => toggleDay(pIdx, tIdx, dIdx)}
                                  className={`px-2 py-0.5 rounded-full text-[11px] font-medium cursor-pointer ${
                                    activeDay
                                      ? 'bg-primary-soft text-primary border border-cyan-200'
                                      : 'bg-slate-100 text-muted'
                                  }`}
                                >
                                  {lbl}
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      );
                    })}
                    <Button size="sm" variant="ghost" onClick={() => addTimeRow(pIdx)}>
                      <Plus className="w-4 h-4" /> Add time
                    </Button>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-border">
          <Button size="sm" variant="secondary" onClick={addMedicine}>
            <Plus className="w-4 h-4" /> Add medicine
          </Button>
          <div className="flex gap-2">
            <Button variant="secondary" onClick={onClose}>
              Cancel
            </Button>
            <Button onClick={handleSave} disabled={saving}>
              {saving ? 'Saving…' : 'Save reminders'}
            </Button>
          </div>
        </div>
      </div>
    </Modal>
  );
}
