/**
 * Emergency QR — Contacts & alerts Tab (S9).
 * Manages up to 2 emergency contacts, notify_on_scan toggle, and Send test alert.
 */

import { useState } from "react";
import {
  AlertCircle,
  Bell,
  CheckCircle2,
  Mail,
  Pencil,
  Phone,
  Plus,
  Send,
  Trash2,
  UserPlus,
} from "lucide-react";
import type {
  EmergencyContactIn,
  EmergencyContactOut,
  TestAlertResponse,
} from "../../api/emergency";
import { EmergencyConfirmDialog } from "../../components/emergency/EmergencyConfirmDialog";
import {
  isValidEmail,
  MAX_CONTACTS,
} from "../../components/emergency/formatters";

export interface ContactsAlertsTabProps {
  contacts: EmergencyContactOut[];
  notifyOnScan: boolean;
  togglingNotify: boolean;
  sendingTestAlert: boolean;
  testAlertResult: TestAlertResponse | null;
  testAlertError: string | null;
  onToggleNotify: (nextValue: boolean) => Promise<void>;
  onCreateContact: (payload: EmergencyContactIn) => Promise<void>;
  onUpdateContact: (
    contactId: string,
    payload: EmergencyContactIn,
  ) => Promise<void>;
  onDeleteContact: (contactId: string) => Promise<void>;
  onSendTestAlert: () => Promise<void>;
}

interface ContactFormState {
  name: string;
  relation: string;
  email: string;
  phone: string;
  telegram_chat_id: string;
  position: number;
}

const EMPTY_FORM: ContactFormState = {
  name: "",
  relation: "",
  email: "",
  phone: "",
  telegram_chat_id: "",
  position: 1,
};

export function ContactsAlertsTab({
  contacts,
  notifyOnScan,
  togglingNotify,
  sendingTestAlert,
  testAlertResult,
  testAlertError,
  onToggleNotify,
  onCreateContact,
  onUpdateContact,
  onDeleteContact,
  onSendTestAlert,
}: ContactsAlertsTabProps) {
  const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState<ContactFormState>(EMPTY_FORM);
  const [formError, setFormError] = useState<string | null>(null);
  const [savingContact, setSavingContact] = useState(false);
  const [deleteTarget, setDeleteTarget] =
    useState<EmergencyContactOut | null>(null);
  const [deleting, setDeleting] = useState(false);

  const openCreate = () => {
    const nextPosition = contacts.some((c) => c.position === 1) ? 2 : 1;
    setEditingId(null);
    setForm({ ...EMPTY_FORM, position: nextPosition });
    setFormError(null);
    setFormOpen(true);
  };

  const openEdit = (contact: EmergencyContactOut) => {
    setEditingId(contact.id);
    setForm({
      name: contact.name,
      relation: contact.relation,
      email: contact.email,
      phone: contact.phone ?? "",
      telegram_chat_id: contact.telegram_chat_id ?? "",
      position: contact.position,
    });
    setFormError(null);
    setFormOpen(true);
  };

  const handleSave = async (event: React.FormEvent) => {
    event.preventDefault();
    setFormError(null);

    const name = form.name.trim();
    const relation = form.relation.trim();
    const email = form.email.trim();
    const phone = form.phone.trim();
    const telegram = form.telegram_chat_id.trim();

    if (!name) {
      setFormError("Contact name is required.");
      return;
    }
    if (!relation) {
      setFormError("Relation is required (e.g. Father, Mother, Spouse).");
      return;
    }
    if (!email || !isValidEmail(email)) {
      setFormError("Enter a valid email address for scan alerts.");
      return;
    }

    const payload: EmergencyContactIn = {
      name,
      relation,
      email,
      phone: phone || null,
      telegram_chat_id: telegram || null,
      position: form.position,
    };

    setSavingContact(true);
    try {
      if (editingId) {
        await onUpdateContact(editingId, payload);
      } else {
        await onCreateContact(payload);
      }
      setFormOpen(false);
      setEditingId(null);
    } catch (err) {
      setFormError(
        err instanceof Error ? err.message : "Failed to save emergency contact.",
      );
    } finally {
      setSavingContact(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await onDeleteContact(deleteTarget.id);
      setDeleteTarget(null);
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Notify on scan & Test alert */}
      <section className="rounded-xl border border-border bg-surface p-5 shadow-sm">
        <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-primary-soft text-primary">
              <Bell className="h-5 w-5" aria-hidden="true" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-text">
                Scan Alert Notifications
              </h2>
              <p className="mt-0.5 text-xs text-muted">
                Email your emergency contacts when your QR code is scanned (10
                minute cooldown, no location data).
              </p>
            </div>
          </div>

          <label className="inline-flex min-h-[44px] cursor-pointer items-center gap-2.5">
            <input
              type="checkbox"
              checked={notifyOnScan}
              disabled={togglingNotify}
              onChange={(e) => void onToggleNotify(e.target.checked)}
              className="h-5 w-5 rounded border-border text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            />
            <span className="text-sm font-medium text-text">
              Notify contacts when the QR is scanned
            </span>
          </label>
        </div>

        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
          <p className="text-xs text-muted">
            Send a clearly marked TEST alert to verify delivery (up to 3/hour).
          </p>
          <button
            type="button"
            onClick={() => void onSendTestAlert()}
            disabled={sendingTestAlert || contacts.length === 0}
            className="inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-primary bg-surface px-4 py-2 text-sm font-semibold text-primary hover:bg-primary-soft focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:opacity-50"
          >
            <Send className="h-4 w-4" aria-hidden="true" />
            {sendingTestAlert ? "Sending test…" : "Send test alert"}
          </button>
        </div>

        {testAlertResult && (
          <div
            role="status"
            className="mt-3 flex items-center gap-2 rounded-lg bg-success-soft px-3 py-2 text-xs font-medium text-success"
          >
            <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>
              Test alert status: <strong>{testAlertResult.status}</strong> (
              {testAlertResult.contact_count} contact
              {testAlertResult.contact_count === 1 ? "" : "s"}).
            </span>
          </div>
        )}

        {testAlertError && (
          <div
            role="alert"
            className="mt-3 flex items-center gap-2 rounded-lg bg-danger-soft px-3 py-2 text-xs font-medium text-danger"
          >
            <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{testAlertError}</span>
          </div>
        )}
      </section>

      {/* Contacts list (max 2) */}
      <section className="rounded-xl border border-border bg-surface p-5 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-text">
              Emergency Contacts ({contacts.length}/{MAX_CONTACTS})
            </h2>
            <p className="mt-0.5 text-xs text-muted">
              Add 1 or 2 trusted contacts. Phone numbers appear on the emergency
              page for tap-to-call; email addresses stay private for alerts.
            </p>
          </div>
          <button
            type="button"
            onClick={openCreate}
            disabled={contacts.length >= MAX_CONTACTS || formOpen}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-white hover:bg-primary-dark focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:opacity-50"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            Add contact
          </button>
        </div>

        {contacts.length === 0 && !formOpen && (
          <div className="mt-4 rounded-xl border border-dashed border-border bg-bg p-6 text-center">
            <UserPlus
              className="mx-auto h-9 w-9 text-muted"
              aria-hidden="true"
            />
            <p className="mt-2 text-sm font-medium text-text">
              No emergency contacts added yet
            </p>
            <p className="mt-1 text-xs text-muted">
              Add up to 2 family contacts so responders can call them and scan
              alerts can notify them.
            </p>
            <button
              type="button"
              onClick={openCreate}
              className="mt-4 inline-flex min-h-[44px] items-center gap-1.5 rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-white hover:bg-primary-dark focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              Add first contact
            </button>
          </div>
        )}

        {contacts.length > 0 && (
          <ul className="mt-4 space-y-3">
            {contacts.map((contact) => (
              <li
                key={contact.id}
                className="flex flex-col justify-between gap-3 rounded-xl border border-border bg-bg p-4 sm:flex-row sm:items-center"
              >
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded-full bg-primary-soft px-2 py-0.5 text-[11px] font-semibold text-primary-dark">
                      Contact {contact.position}
                    </span>
                    <span className="text-sm font-semibold text-text">
                      {contact.name}
                    </span>
                    <span className="text-xs text-muted">
                      ({contact.relation})
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted">
                    <span className="inline-flex items-center gap-1">
                      <Mail className="h-3.5 w-3.5" aria-hidden="true" />
                      {contact.email}
                    </span>
                    {contact.phone && (
                      <span className="inline-flex items-center gap-1">
                        <Phone className="h-3.5 w-3.5" aria-hidden="true" />
                        {contact.phone}
                      </span>
                    )}
                    {contact.telegram_chat_id && (
                      <span>Telegram: {contact.telegram_chat_id}</span>
                    )}
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => openEdit(contact)}
                    className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-border bg-surface px-3 py-2 text-xs font-semibold text-text hover:bg-bg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                  >
                    <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                    Edit
                  </button>
                  <button
                    type="button"
                    onClick={() => setDeleteTarget(contact)}
                    className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-danger/30 bg-surface px-3 py-2 text-xs font-semibold text-danger hover:bg-danger-soft focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    Delete
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}

        {formOpen && (
          <form
            onSubmit={(e) => void handleSave(e)}
            className="mt-4 space-y-4 rounded-xl border border-primary/30 bg-bg p-4"
          >
            <h3 className="text-sm font-semibold text-text">
              {editingId ? "Edit Emergency Contact" : "New Emergency Contact"}
            </h3>

            {formError && (
              <div
                role="alert"
                className="flex items-center gap-2 rounded-lg bg-danger-soft px-3 py-2 text-xs font-medium text-danger"
              >
                <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{formError}</span>
              </div>
            )}

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="contact-name"
                  className="block text-xs font-medium text-text"
                >
                  Full name *
                </label>
                <input
                  id="contact-name"
                  type="text"
                  required
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  placeholder="e.g. Suresh Kulkarni"
                  className="mt-1 min-h-[44px] w-full rounded-lg border border-border bg-surface px-3 py-2 text-sm text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                />
              </div>

              <div>
                <label
                  htmlFor="contact-relation"
                  className="block text-xs font-medium text-text"
                >
                  Relation *
                </label>
                <input
                  id="contact-relation"
                  type="text"
                  required
                  value={form.relation}
                  onChange={(e) =>
                    setForm({ ...form, relation: e.target.value })
                  }
                  placeholder="e.g. Father, Mother, Spouse"
                  className="mt-1 min-h-[44px] w-full rounded-lg border border-border bg-surface px-3 py-2 text-sm text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                />
              </div>

              <div>
                <label
                  htmlFor="contact-email"
                  className="block text-xs font-medium text-text"
                >
                  Email (for scan alerts) *
                </label>
                <input
                  id="contact-email"
                  type="email"
                  required
                  value={form.email}
                  onChange={(e) => setForm({ ...form, email: e.target.value })}
                  placeholder="name@example.com"
                  className="mt-1 min-h-[44px] w-full rounded-lg border border-border bg-surface px-3 py-2 text-sm text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                />
              </div>

              <div>
                <label
                  htmlFor="contact-phone"
                  className="block text-xs font-medium text-text"
                >
                  Phone (for responder tap-to-call)
                </label>
                <input
                  id="contact-phone"
                  type="tel"
                  value={form.phone}
                  onChange={(e) => setForm({ ...form, phone: e.target.value })}
                  placeholder="+91 90000 00001"
                  className="mt-1 min-h-[44px] w-full rounded-lg border border-border bg-surface px-3 py-2 text-sm text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                />
              </div>

              <div>
                <label
                  htmlFor="contact-telegram"
                  className="block text-xs font-medium text-text"
                >
                  Telegram chat ID (optional)
                </label>
                <input
                  id="contact-telegram"
                  type="text"
                  value={form.telegram_chat_id}
                  onChange={(e) =>
                    setForm({ ...form, telegram_chat_id: e.target.value })
                  }
                  placeholder="Optional numeric chat id"
                  className="mt-1 min-h-[44px] w-full rounded-lg border border-border bg-surface px-3 py-2 text-sm text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                />
              </div>

              <div>
                <label
                  htmlFor="contact-position"
                  className="block text-xs font-medium text-text"
                >
                  Display order
                </label>
                <select
                  id="contact-position"
                  value={form.position}
                  onChange={(e) =>
                    setForm({ ...form, position: Number(e.target.value) })
                  }
                  className="mt-1 min-h-[44px] w-full rounded-lg border border-border bg-surface px-3 py-2 text-sm text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                >
                  <option value={1}>Primary (1)</option>
                  <option value={2}>Secondary (2)</option>
                </select>
              </div>
            </div>

            <div className="flex justify-end gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => {
                  setFormOpen(false);
                  setEditingId(null);
                  setFormError(null);
                }}
                disabled={savingContact}
                className="min-h-[44px] rounded-lg border border-border bg-surface px-4 py-2 text-sm font-medium text-text hover:bg-bg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingContact}
                className="min-h-[44px] rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-white hover:bg-primary-dark focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:opacity-50"
              >
                {savingContact ? "Saving…" : "Save contact"}
              </button>
            </div>
          </form>
        )}
      </section>

      <EmergencyConfirmDialog
        open={deleteTarget !== null}
        title="Remove emergency contact?"
        description={
          deleteTarget
            ? `${deleteTarget.name} (${deleteTarget.relation}) will no longer appear on your emergency page or receive scan alerts.`
            : ""
        }
        confirmLabel="Remove contact"
        busy={deleting}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => void handleConfirmDelete()}
      />
    </div>
  );
}
