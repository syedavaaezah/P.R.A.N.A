/**
 * Emergency QR — Profile Tab (S9).
 * Manages blood group, allergies, guided & free-text conditions, headline condition,
 * critical medications (max 8), notes (<= 200 chars), pending suggestions, and responder preview.
 */

import { useEffect, useMemo, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  Eye,
  Plus,
  Save,
  ShieldCheck,
  Trash2,
  X,
} from "lucide-react";
import {
  BLOOD_GROUPS,
  type BloodGroup,
  type EmergencyConditionItem,
  type EmergencyMedicationItem,
  type EmergencyProfilePayload,
  type EmergencySuggestionItem,
  type GuidanceConditionSummary,
} from "../../api/emergency";
import {
  MAX_ALLERGIES,
  MAX_CHIP_LENGTH,
  MAX_CONDITIONS,
  MAX_MEDICATIONS,
  MAX_NOTES_LENGTH,
} from "../../components/emergency/formatters";
import { EmergencySuggestionsBanner } from "./EmergencySuggestionsBanner";

export interface ProfileTabProps {
  profile: EmergencyProfilePayload | null;
  guidanceConditions: GuidanceConditionSummary[];
  prescriptionSuggestions: EmergencyMedicationItem[];
  suggestions: EmergencySuggestionItem[];
  suggestionActingId: string | null;
  suggestionError: string | null;
  saving: boolean;
  saveError: string | null;
  saveSuccess: string | null;
  onSaveProfile: (payload: EmergencyProfilePayload) => Promise<void>;
  onApproveSuggestion: (id: string) => void;
  onDismissSuggestion: (id: string) => void;
  onOpenPreview: () => void;
}

const DEFAULT_PROFILE: EmergencyProfilePayload = {
  blood_group: "unknown",
  allergies: [],
  conditions: [],
  headline_condition_key: null,
  critical_medications: [],
  notes: "",
  notify_on_scan: true,
};

export function ProfileTab({
  profile,
  guidanceConditions,
  prescriptionSuggestions,
  suggestions,
  suggestionActingId,
  suggestionError,
  saving,
  saveError,
  saveSuccess,
  onSaveProfile,
  onApproveSuggestion,
  onDismissSuggestion,
  onOpenPreview,
}: ProfileTabProps) {
  const [bloodGroup, setBloodGroup] = useState<BloodGroup>(
    profile?.blood_group ?? DEFAULT_PROFILE.blood_group,
  );
  const [allergies, setAllergies] = useState<string[]>(
    profile?.allergies ?? [],
  );
  const [conditions, setConditions] = useState<EmergencyConditionItem[]>(
    profile?.conditions ?? [],
  );
  const [headlineKey, setHeadlineKey] = useState<string | null>(
    profile?.headline_condition_key ?? null,
  );
  const [medications, setMedications] = useState<EmergencyMedicationItem[]>(
    profile?.critical_medications ?? [],
  );
  const [notes, setNotes] = useState<string>(profile?.notes ?? "");

  // Inputs
  const [allergyInput, setAllergyInput] = useState("");
  const [conditionInput, setConditionInput] = useState("");
  const [showConditionMenu, setShowConditionMenu] = useState(false);
  const [medNameInput, setMedNameInput] = useState("");
  const [medDoseInput, setMedDoseInput] = useState("");
  const [validationError, setValidationError] = useState<string | null>(null);

  useEffect(() => {
    if (!profile) return;
    setBloodGroup(profile.blood_group);
    setAllergies(profile.allergies);
    setConditions(profile.conditions);
    setHeadlineKey(profile.headline_condition_key);
    setMedications(profile.critical_medications);
    setNotes(profile.notes);
  }, [profile]);

  const guidedSelected = useMemo(
    () => conditions.filter((c) => Boolean(c.guidance_key)),
    [conditions],
  );

  // Keep headlineKey valid against selected guided conditions
  useEffect(() => {
    const validKeys = new Set(
      guidedSelected
        .map((c) => c.guidance_key)
        .filter((k): k is string => Boolean(k)),
    );
    if (validKeys.size === 0) {
      if (headlineKey !== null) setHeadlineKey(null);
      return;
    }
    if (!headlineKey || !validKeys.has(headlineKey)) {
      const firstKey = guidedSelected[0]?.guidance_key ?? null;
      setHeadlineKey(firstKey);
    }
  }, [guidedSelected, headlineKey]);

  const filteredGuidance = useMemo(() => {
    const q = conditionInput.trim().toLowerCase();
    const chosenKeys = new Set(
      conditions
        .map((c) => c.guidance_key)
        .filter((k): k is string => Boolean(k)),
    );
    return guidanceConditions.filter((g) => {
      if (chosenKeys.has(g.key)) return false;
      if (!q) return true;
      return (
        g.display_name.toLowerCase().includes(q) ||
        g.key.toLowerCase().includes(q)
      );
    });
  }, [conditionInput, conditions, guidanceConditions]);

  const addAllergy = () => {
    const trimmed = allergyInput.trim();
    if (!trimmed) return;
    if (trimmed.length > MAX_CHIP_LENGTH) {
      setValidationError(
        `Each allergy must be at most ${MAX_CHIP_LENGTH} characters.`,
      );
      return;
    }
    if (allergies.length >= MAX_ALLERGIES) {
      setValidationError(`You can list up to ${MAX_ALLERGIES} allergies.`);
      return;
    }
    if (allergies.some((a) => a.toLowerCase() === trimmed.toLowerCase())) {
      setAllergyInput("");
      return;
    }
    setValidationError(null);
    setAllergies((prev) => [...prev, trimmed]);
    setAllergyInput("");
  };

  const addConditionItem = (item: EmergencyConditionItem) => {
    const label = item.label.trim();
    if (!label) return;
    if (label.length > MAX_CHIP_LENGTH) {
      setValidationError(
        `Each condition must be at most ${MAX_CHIP_LENGTH} characters.`,
      );
      return;
    }
    if (conditions.length >= MAX_CONDITIONS) {
      setValidationError(`You can list up to ${MAX_CONDITIONS} conditions.`);
      return;
    }
    const exists = conditions.some(
      (c) =>
        c.label.toLowerCase() === label.toLowerCase() ||
        (item.guidance_key && c.guidance_key === item.guidance_key),
    );
    if (exists) {
      setConditionInput("");
      setShowConditionMenu(false);
      return;
    }
    setValidationError(null);
    setConditions((prev) => [...prev, { ...item, label }]);
    setConditionInput("");
    setShowConditionMenu(false);
  };

  const addFreeTextCondition = () => {
    const trimmed = conditionInput.trim();
    if (!trimmed) return;
    const matched = guidanceConditions.find(
      (g) =>
        g.display_name.toLowerCase() === trimmed.toLowerCase() ||
        g.key.toLowerCase() === trimmed.toLowerCase(),
    );
    if (matched) {
      addConditionItem({
        label: matched.display_name,
        guidance_key: matched.key,
      });
    } else {
      addConditionItem({ label: trimmed, guidance_key: null });
    }
  };

  const addMedication = (med: EmergencyMedicationItem) => {
    const name = med.name.trim();
    const dose = med.dose.trim();
    if (!name) {
      setValidationError("Enter a medication name before adding.");
      return;
    }
    if (medications.length >= MAX_MEDICATIONS) {
      setValidationError(
        `Critical medications are limited to ${MAX_MEDICATIONS}. Remove one first.`,
      );
      return;
    }
    const duplicate = medications.some(
      (m) =>
        m.name.toLowerCase() === name.toLowerCase() &&
        m.dose.toLowerCase() === dose.toLowerCase(),
    );
    if (duplicate) return;
    setValidationError(null);
    setMedications((prev) => [...prev, { name, dose }]);
  };

  const handleManualMedAdd = () => {
    if (!medNameInput.trim()) {
      setValidationError("Medication name is required.");
      return;
    }
    addMedication({ name: medNameInput, dose: medDoseInput });
    setMedNameInput("");
    setMedDoseInput("");
  };

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setValidationError(null);

    if (notes.length > MAX_NOTES_LENGTH) {
      setValidationError(`Notes must be at most ${MAX_NOTES_LENGTH} characters.`);
      return;
    }
    if (medications.length > MAX_MEDICATIONS) {
      setValidationError(`Maximum ${MAX_MEDICATIONS} medications allowed.`);
      return;
    }

    await onSaveProfile({
      blood_group: bloodGroup,
      allergies,
      conditions,
      headline_condition_key: headlineKey,
      critical_medications: medications,
      notes,
      notify_on_scan: profile?.notify_on_scan ?? true,
    });
  };

  return (
    <div className="space-y-5">
      <EmergencySuggestionsBanner
        suggestions={suggestions}
        actingId={suggestionActingId}
        error={suggestionError}
        onApprove={onApproveSuggestion}
        onDismiss={onDismissSuggestion}
      />

      <form
        onSubmit={(e) => void handleSubmit(e)}
        className="space-y-5 rounded-xl border border-border bg-surface p-5 shadow-sm"
      >
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-4">
          <div>
            <h2 className="text-base font-semibold text-text">
              Responder Profile Details
            </h2>
            <p className="mt-0.5 text-xs text-muted">
              Only essential emergency information is shown when your QR is
              scanned.
            </p>
          </div>
          <button
            type="button"
            onClick={onOpenPreview}
            className="inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-primary/40 bg-primary-soft px-3.5 py-2 text-xs font-semibold text-primary-dark hover:bg-primary-soft/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          >
            <Eye className="h-4 w-4" aria-hidden="true" />
            Preview what responders see
          </button>
        </div>

        {(validationError || saveError) && (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-lg border border-danger/30 bg-danger-soft px-3.5 py-2.5 text-sm text-danger"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{validationError || saveError}</span>
          </div>
        )}

        {saveSuccess && (
          <div
            role="status"
            className="flex items-center gap-2 rounded-lg border border-success/30 bg-success-soft px-3.5 py-2.5 text-sm font-medium text-success"
          >
            <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{saveSuccess}</span>
          </div>
        )}

        {/* Blood group */}
        <div>
          <label
            htmlFor="emergency-blood-group"
            className="block text-sm font-medium text-text"
          >
            Blood group
          </label>
          <select
            id="emergency-blood-group"
            value={bloodGroup}
            onChange={(e) => setBloodGroup(e.target.value as BloodGroup)}
            className="mt-1.5 min-h-[44px] w-full rounded-lg border border-border bg-surface px-3 py-2 text-sm text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary sm:max-w-xs"
          >
            {BLOOD_GROUPS.map((bg) => (
              <option key={bg} value={bg}>
                {bg === "unknown" ? "Unknown / Not sure" : bg}
              </option>
            ))}
          </select>
          <p className="mt-1 text-xs text-muted">
            Displayed as patient-reported (never used for transfusion decisions).
          </p>
        </div>

        {/* Allergies chips */}
        <div>
          <label
            htmlFor="emergency-allergy-input"
            className="block text-sm font-medium text-text"
          >
            Allergies ({allergies.length}/{MAX_ALLERGIES})
          </label>
          <div className="mt-1.5 flex gap-2">
            <input
              id="emergency-allergy-input"
              type="text"
              value={allergyInput}
              maxLength={MAX_CHIP_LENGTH}
              placeholder="e.g. Penicillin, Peanuts"
              onChange={(e) => setAllergyInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === ",") {
                  e.preventDefault();
                  addAllergy();
                }
              }}
              className="min-h-[44px] flex-1 rounded-lg border border-border bg-surface px-3 py-2 text-sm text-text placeholder:text-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            />
            <button
              type="button"
              onClick={addAllergy}
              disabled={allergies.length >= MAX_ALLERGIES}
              className="inline-flex min-h-[44px] items-center gap-1 rounded-lg border border-border bg-bg px-3.5 py-2 text-sm font-medium text-text hover:bg-border/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:opacity-50"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              Add
            </button>
          </div>
          {allergies.length > 0 && (
            <div className="mt-2.5 flex flex-wrap gap-2">
              {allergies.map((allergy, idx) => (
                <span
                  key={`${allergy}-${idx}`}
                  className="inline-flex items-center gap-1.5 rounded-full border border-border bg-bg px-3 py-1 text-xs font-medium text-text"
                >
                  {allergy}
                  <button
                    type="button"
                    aria-label={`Remove allergy ${allergy}`}
                    onClick={() =>
                      setAllergies((prev) => prev.filter((_, i) => i !== idx))
                    }
                    className="rounded-full p-0.5 text-muted hover:text-danger focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                  >
                    <X className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </span>
              ))}
            </div>
          )}
        </div>

        {/* Conditions chips with guidance autocomplete */}
        <div className="relative">
          <label
            htmlFor="emergency-condition-input"
            className="block text-sm font-medium text-text"
          >
            Medical conditions ({conditions.length}/{MAX_CONDITIONS})
          </label>
          <p className="mt-0.5 text-xs text-muted">
            Select a recognised condition for automatic first-aid guidance, or
            type any condition.
          </p>
          <div className="mt-1.5 flex gap-2">
            <input
              id="emergency-condition-input"
              type="text"
              value={conditionInput}
              maxLength={MAX_CHIP_LENGTH}
              placeholder="Search e.g. Epilepsy, Diabetes, Asthma..."
              onFocus={() => setShowConditionMenu(true)}
              onBlur={() => {
                setTimeout(() => setShowConditionMenu(false), 150);
              }}
              onChange={(e) => {
                setConditionInput(e.target.value);
                setShowConditionMenu(true);
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  addFreeTextCondition();
                }
              }}
              className="min-h-[44px] flex-1 rounded-lg border border-border bg-surface px-3 py-2 text-sm text-text placeholder:text-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            />
            <button
              type="button"
              onClick={addFreeTextCondition}
              disabled={conditions.length >= MAX_CONDITIONS}
              className="inline-flex min-h-[44px] items-center gap-1 rounded-lg border border-border bg-bg px-3.5 py-2 text-sm font-medium text-text hover:bg-border/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:opacity-50"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              Add
            </button>
          </div>

          {showConditionMenu && filteredGuidance.length > 0 && (
            <ul
              role="listbox"
              aria-label="Conditions with first-aid guidance"
              className="absolute z-20 mt-1 max-h-52 w-full overflow-y-auto rounded-lg border border-border bg-surface py-1 shadow-lg"
            >
              {filteredGuidance.map((item) => (
                <li key={item.key}>
                  <button
                    type="button"
                    onMouseDown={(e) => {
                      e.preventDefault();
                      addConditionItem({
                        label: item.display_name,
                        guidance_key: item.key,
                      });
                    }}
                    className="flex min-h-[44px] w-full items-center justify-between gap-2 px-3 py-2 text-left text-sm hover:bg-primary-soft focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                  >
                    <span className="font-medium text-text">
                      {item.display_name}
                    </span>
                    <span className="inline-flex items-center gap-1 rounded-full bg-success-soft px-2 py-0.5 text-[11px] font-semibold text-success">
                      <ShieldCheck className="h-3 w-3" aria-hidden="true" />
                      Guidance available
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}

          {conditions.length > 0 && (
            <div className="mt-2.5 flex flex-wrap gap-2">
              {conditions.map((cond, idx) => (
                <span
                  key={`${cond.label}-${idx}`}
                  className="inline-flex items-center gap-1.5 rounded-full border border-border bg-bg px-3 py-1 text-xs font-medium text-text"
                >
                  <span>{cond.label}</span>
                  {cond.guidance_key && (
                    <span className="inline-flex items-center gap-0.5 rounded-full bg-success-soft px-1.5 py-0.5 text-[10px] font-semibold text-success">
                      <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                      Guidance available
                    </span>
                  )}
                  <button
                    type="button"
                    aria-label={`Remove condition ${cond.label}`}
                    onClick={() =>
                      setConditions((prev) => prev.filter((_, i) => i !== idx))
                    }
                    className="rounded-full p-0.5 text-muted hover:text-danger focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                  >
                    <X className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </span>
              ))}
            </div>
          )}
        </div>

        {/* Headline condition */}
        <div>
          <label
            htmlFor="emergency-headline-condition"
            className="block text-sm font-medium text-text"
          >
            Headline condition banner
          </label>
          <select
            id="emergency-headline-condition"
            value={headlineKey ?? ""}
            disabled={guidedSelected.length === 0}
            onChange={(e) => setHeadlineKey(e.target.value || null)}
            className="mt-1.5 min-h-[44px] w-full rounded-lg border border-border bg-surface px-3 py-2 text-sm text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:bg-bg disabled:text-muted sm:max-w-md"
          >
            {guidedSelected.length === 0 ? (
              <option value="">
                Add a condition with first-aid guidance to set a headline banner
              </option>
            ) : (
              guidedSelected.map((c) => (
                <option key={c.guidance_key ?? c.label} value={c.guidance_key ?? ""}>
                  {c.label}
                </option>
              ))
            )}
          </select>
        </div>

        {/* Critical medications (max 8) */}
        <div>
          <div className="flex items-center justify-between">
            <label className="block text-sm font-medium text-text">
              Critical medications ({medications.length}/{MAX_MEDICATIONS} max)
            </label>
          </div>
          <p className="mt-0.5 text-xs text-muted">
            Select from confirmed prescriptions or add manually. Maximum 8
            medicines are displayed to responders.
          </p>

          {prescriptionSuggestions.length > 0 && (
            <div className="mt-2.5">
              <div className="text-xs font-medium text-muted">
                From your confirmed prescriptions:
              </div>
              <div className="mt-1.5 flex flex-wrap gap-2">
                {prescriptionSuggestions.map((med, idx) => {
                  const alreadyAdded = medications.some(
                    (m) =>
                      m.name.toLowerCase() === med.name.toLowerCase() &&
                      m.dose.toLowerCase() === med.dose.toLowerCase(),
                  );
                  return (
                    <button
                      key={`${med.name}-${med.dose}-${idx}`}
                      type="button"
                      disabled={
                        alreadyAdded || medications.length >= MAX_MEDICATIONS
                      }
                      onClick={() => addMedication(med)}
                      className="inline-flex min-h-[36px] items-center gap-1 rounded-full border border-primary/30 bg-primary-soft px-3 py-1 text-xs font-medium text-primary-dark hover:bg-primary-soft/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:opacity-50"
                    >
                      <Plus className="h-3 w-3" aria-hidden="true" />
                      {med.name}
                      {med.dose ? ` ${med.dose}` : ""}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-5">
            <input
              type="text"
              aria-label="Medication name"
              value={medNameInput}
              placeholder="Medicine name (e.g. Levetiracetam)"
              onChange={(e) => setMedNameInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  handleManualMedAdd();
                }
              }}
              className="min-h-[44px] rounded-lg border border-border bg-surface px-3 py-2 text-sm text-text placeholder:text-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary sm:col-span-2"
            />
            <input
              type="text"
              aria-label="Medication dose"
              value={medDoseInput}
              placeholder="Dose (e.g. 500 mg)"
              onChange={(e) => setMedDoseInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  handleManualMedAdd();
                }
              }}
              className="min-h-[44px] rounded-lg border border-border bg-surface px-3 py-2 text-sm text-text placeholder:text-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary sm:col-span-2"
            />
            <button
              type="button"
              onClick={handleManualMedAdd}
              disabled={medications.length >= MAX_MEDICATIONS}
              className="inline-flex min-h-[44px] items-center justify-center gap-1 rounded-lg border border-border bg-bg px-3 py-2 text-sm font-medium text-text hover:bg-border/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:opacity-50"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              Add
            </button>
          </div>

          {medications.length > 0 && (
            <ul className="mt-3 divide-y divide-border rounded-lg border border-border">
              {medications.map((med, idx) => (
                <li
                  key={`${med.name}-${idx}`}
                  className="flex items-center justify-between gap-3 px-3 py-2.5 text-sm"
                >
                  <div>
                    <span className="font-medium text-text">{med.name}</span>
                    {med.dose && (
                      <span className="ml-2 text-muted">{med.dose}</span>
                    )}
                  </div>
                  <button
                    type="button"
                    aria-label={`Remove medication ${med.name}`}
                    onClick={() =>
                      setMedications((prev) => prev.filter((_, i) => i !== idx))
                    }
                    className="inline-flex h-10 w-10 items-center justify-center rounded-lg text-muted hover:bg-danger-soft hover:text-danger focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                  >
                    <Trash2 className="h-4 w-4" aria-hidden="true" />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        {/* Notes (<= 200 chars) */}
        <div>
          <div className="flex items-center justify-between">
            <label
              htmlFor="emergency-notes"
              className="block text-sm font-medium text-text"
            >
              Responder notes (optional)
            </label>
            <span className="text-xs text-muted">
              {notes.length}/{MAX_NOTES_LENGTH}
            </span>
          </div>
          <textarea
            id="emergency-notes"
            rows={3}
            maxLength={MAX_NOTES_LENGTH}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Short practical note (e.g. 'Check blood sugar first; inhaler in right pocket')"
            className="mt-1.5 w-full rounded-lg border border-border bg-surface px-3 py-2 text-sm text-text placeholder:text-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          />
        </div>

        <div className="flex flex-wrap items-center justify-end gap-3 border-t border-border pt-4">
          <button
            type="submit"
            disabled={saving}
            className="inline-flex min-h-[44px] items-center gap-2 rounded-lg bg-primary px-5 py-2.5 text-sm font-semibold text-white hover:bg-primary-dark focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:opacity-50"
          >
            <Save className="h-4 w-4" aria-hidden="true" />
            {saving ? "Saving…" : "Save emergency profile"}
          </button>
        </div>
      </form>
    </div>
  );
}
