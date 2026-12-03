import { useEffect, useState } from 'react';
import { Bell, BellOff, CheckCircle2, AlertTriangle } from 'lucide-react';
import { Button, Input, Modal, Select } from '../ui';
import { api } from '../../api/client';
import { useAuth } from '../../lib/authContext';
import { useToast } from '../ui/ToastContext';

function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

export function NotificationSettingsModal({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const { settings, updateSettingsState } = useAuth();
  const { showToast } = useToast();
  const [form, setForm] = useState(settings);
  const [saving, setSaving] = useState(false);
  const [pushBusy, setPushBusy] = useState(false);
  const [subscribed, setSubscribed] = useState(false);

  const pushSupported =
    typeof window !== 'undefined' &&
    'Notification' in window &&
    'serviceWorker' in navigator &&
    'PushManager' in window;
  const permission = pushSupported ? Notification.permission : 'denied';

  useEffect(() => {
    setForm(settings);
    if (!pushSupported) return;
    navigator.serviceWorker.getRegistration('/sw.js').then((reg) => {
      if (!reg) return;
      reg.pushManager.getSubscription().then((sub) => setSubscribed(Boolean(sub)));
    });
  }, [settings, open, pushSupported]);

  const handleTurnOnPush = async () => {
    if (!pushSupported) return;
    setPushBusy(true);
    try {
      const result = await Notification.requestPermission();
      if (result !== 'granted') {
        showToast('Browser permission was not granted.', 'error');
        return;
      }
      const reg = await navigator.serviceWorker.register('/sw.js');
      const { key } = await api.getVapidKey();
      const sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(key).buffer as ArrayBuffer,
      });
      const json = sub.toJSON();
      await api.subscribePush({
        endpoint: sub.endpoint,
        keys: {
          p256dh: json.keys?.p256dh || '',
          auth: json.keys?.auth || '',
        },
        user_agent: navigator.userAgent.slice(0, 120),
      });
      setSubscribed(true);
      showToast('Browser notifications turned on.');
    } catch {
      showToast('Could not enable push notifications on this browser.', 'error');
    } finally {
      setPushBusy(false);
    }
  };

  const handleTurnOffPush = async () => {
    if (!pushSupported) return;
    setPushBusy(true);
    try {
      const reg = await navigator.serviceWorker.getRegistration('/sw.js');
      const sub = await reg?.pushManager.getSubscription();
      if (sub) {
        await api.unsubscribePush(sub.endpoint);
        await sub.unsubscribe();
      }
      setSubscribed(false);
      showToast('Browser notifications turned off.', 'info');
    } finally {
      setPushBusy(false);
    }
  };

  const handleTestPush = async () => {
    setPushBusy(true);
    try {
      await api.testPush();
      showToast('Test notification requested.');
    } catch {
      showToast('Could not send test notification.', 'error');
    } finally {
      setPushBusy(false);
    }
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      const updated = await api.updateSettings(form);
      updateSettingsState(updated);
      showToast('Notification and meal settings saved.');
      onClose();
    } catch {
      showToast('Could not save settings.', 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal open={open} onClose={onClose} title="Notification settings" maxWidth="max-w-lg">
      <div className="space-y-6">
        {/* Browser notifications */}
        <section className="space-y-3">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="text-[15px] font-semibold text-text">Browser notifications</h3>
              <p className="text-[13px] text-muted">
                Delivered via Web Push when medication doses become due.
              </p>
            </div>
            {permission === 'denied' ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-danger-soft text-danger px-2.5 py-1 text-[12px] font-medium">
                <AlertTriangle className="w-3.5 h-3.5" /> Blocked
              </span>
            ) : subscribed ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-success-soft text-success px-2.5 py-1 text-[12px] font-medium">
                <CheckCircle2 className="w-3.5 h-3.5" /> On
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 text-muted px-2.5 py-1 text-[12px] font-medium">
                <BellOff className="w-3.5 h-3.5" /> Off
              </span>
            )}
          </div>

          {!pushSupported ? (
            <p className="text-[13px] text-warning bg-warning-soft border border-amber-200 rounded-lg p-3">
              Web Push is not supported in this browser environment.
            </p>
          ) : permission === 'denied' ? (
            <p className="text-[13px] text-danger bg-danger-soft border border-red-200 rounded-lg p-3">
              Notifications are blocked in your browser. Allow them in site settings to turn on reminders.
            </p>
          ) : (
            <div className="flex flex-wrap gap-2">
              {!subscribed ? (
                <Button size="sm" onClick={handleTurnOnPush} disabled={pushBusy}>
                  <Bell className="w-4 h-4" /> Turn on
                </Button>
              ) : (
                <>
                  <Button size="sm" variant="secondary" onClick={handleTestPush} disabled={pushBusy}>
                    Send test notification
                  </Button>
                  <Button size="sm" variant="ghost" onClick={handleTurnOffPush} disabled={pushBusy}>
                    Turn off
                  </Button>
                </>
              )}
            </div>
          )}

          <label className="flex items-start gap-3 rounded-lg border border-border p-3 cursor-pointer">
            <input
              type="checkbox"
              checked={form.push_show_names}
              onChange={(e) => setForm({ ...form, push_show_names: e.target.checked })}
              className="mt-1 h-4 w-4 accent-primary"
            />
            <div>
              <span className="block text-[14px] font-medium text-text">
                Show medicine names in notifications
              </span>
              <span className="block text-[12px] text-muted">
                Off keeps your lock screen private (shows “A medicine dose is due”).
              </span>
            </div>
          </label>
          <p className="text-[12px] text-muted">
            On iPhone, add PRANA to your Home Screen first. Desktop browsers must be open to receive pushes.
          </p>
        </section>

        {/* Meal times */}
        <section className="space-y-3 pt-4 border-t border-border">
          <div>
            <h3 className="text-[15px] font-semibold text-text">Meal times</h3>
            <p className="text-[13px] text-muted">Reminders move automatically with these times.</p>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Input
              label="Breakfast"
              type="time"
              value={form.meal_times.breakfast}
              onChange={(e) =>
                setForm({
                  ...form,
                  meal_times: { ...form.meal_times, breakfast: e.target.value },
                })
              }
            />
            <Input
              label="Lunch"
              type="time"
              value={form.meal_times.lunch}
              onChange={(e) =>
                setForm({
                  ...form,
                  meal_times: { ...form.meal_times, lunch: e.target.value },
                })
              }
            />
            <Input
              label="Dinner"
              type="time"
              value={form.meal_times.dinner}
              onChange={(e) =>
                setForm({
                  ...form,
                  meal_times: { ...form.meal_times, dinner: e.target.value },
                })
              }
            />
            <Input
              label="Bedtime"
              type="time"
              value={form.meal_times.bedtime}
              onChange={(e) =>
                setForm({
                  ...form,
                  meal_times: { ...form.meal_times, bedtime: e.target.value },
                })
              }
            />
          </div>
          <Select
            label="Timezone"
            value={form.timezone}
            onChange={(e) => setForm({ ...form, timezone: e.target.value })}
          >
            <option value="Asia/Kolkata">Asia/Kolkata (IST)</option>
            <option value="UTC">UTC</option>
            <option value="America/New_York">America/New_York</option>
            <option value="Europe/London">Europe/London</option>
          </Select>
        </section>

        <div className="flex justify-end gap-3 pt-2 border-t border-border">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={handleSave} disabled={saving}>
            {saving ? 'Saving…' : 'Save settings'}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
