import { useMemo } from "react";
import { editField, fieldValue, unresolvedFlags, canApprove, isApproved } from "./orderDraft.js";
import { destinationsFor } from "./destinations.js";
import { TEMPLATES } from "./templates.js";
import FormDialog from "./FormDialog.jsx";
import FormPaper from "./FormPaper.jsx";
import DestinationSelector from "./DestinationSelector.jsx";
import { MUTED, SECTION_HEADING } from "./ui.js";

// Chart facts the doctor should see while writing the order.
function SafetyBanner({ draft, patientKey, template }) {
  const alert = template.safetyFields.some((name) => fieldValue(draft, name));
  const missing = patientKey ? "None recorded" : "Unknown — no chart loaded";
  return (
    <div
      role="note"
      style={{
        background: alert ? "#fee2e2" : "#f1f5f9",
        border: `1px solid ${alert ? "#ef4444" : "#cbd5e1"}`,
        borderRadius: 8,
        padding: "8px 12px",
        fontSize: 14,
        marginBottom: 12,
      }}
    >
      {template.safetyFields.map((name) => (
        <div key={name}>
          <strong>{template.fields[name].label}:</strong> {fieldValue(draft, name) || missing}
        </div>
      ))}
    </div>
  );
}

// The pop-up for one order in progress.
export default function OrderEditor({
  order,
  destinations: allDestinations,
  suggestions,
  autofill,
  extracting,
  unfilled,
  failed,
  sendable,
  onAutofill,
  onAssignTranscript,
  onChange,
  onApprove,
  onCount,
  onRemoveForm,
  onDestination,
  onSend,
  onRemove,
  onClose,
}) {
  const { forms } = order;
  const template = TEMPLATES[forms[0].formType];
  const destinations = useMemo(
    () => destinationsFor(allDestinations, forms[0].formType),
    [allDestinations, forms[0].formType]
  );
  const flags = forms.map(unresolvedFlags);
  const flagCount = flags.reduce((count, list) => count + list.length, 0);
  const approved = forms.every(isApproved);
  const approvable = forms.every(canApprove);
  const started = forms.filter((draft) => fieldValue(draft, template.subjectField)).length;
  const removeForm = (index) => {
    const medicine = fieldValue(forms[index], template.subjectField) || "no medicine yet";
    if (window.confirm(`Delete prescription ${index + 1} (${medicine})? Its details will be lost.`)) onRemoveForm(index);
  };
  const note = { ...MUTED, margin: "0 0 10px" };

  return (
    <FormDialog label={template.label} maxWidth={template.maxWidth} onClose={onClose}>
      <button type="button" disabled={!autofill.enabled || extracting} onClick={onAutofill} style={{ marginBottom: 6 }}>
        {extracting ? "Auto-filling..." : "Auto-fill from transcript"}
      </button>
      {!autofill.enabled && <p style={note}>{autofill.reason}</p>}
      {autofill.assignable && (
        <button type="button" onClick={onAssignTranscript} style={{ marginBottom: 10 }}>
          This recording is about patient ID {order.patientKey}
        </button>
      )}
      {unfilled && (
        <p role="status" style={note}>
          Auto-fill added nothing new to this form.
        </p>
      )}
      {failed && (
        <p role="alert" style={{ ...note, color: "#b91c1c" }}>
          Auto-fill failed. Try again, or fill in the form by hand.
        </p>
      )}
      {template.multiple && (
        <label style={{ display: "block", marginBottom: 10 }}>
          Number of prescriptions{" "}
          <select value={forms.length} onChange={(e) => onCount(Number(e.target.value))}>
            {Array.from({ length: template.maxForms - Math.max(started, 1) + 1 }, (_, i) => Math.max(started, 1) + i).map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </label>
      )}
      {template.safetyFields && <SafetyBanner draft={forms[0]} patientKey={order.patientKey} template={template} />}
      <div style={{ fontSize: 14, fontWeight: 600, marginBottom: 8 }}>
        {flagCount === 0 ? "No unresolved flags" : `${flagCount} unresolved flag${flagCount === 1 ? "" : "s"}`}
      </div>
      {forms.map((draft, index) => (
        <div key={index}>
          {template.multiple && (
            <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
              <h3 style={SECTION_HEADING}>
                Prescription {index + 1} of {forms.length}
              </h3>
              {forms.length > 1 && (
                <button type="button" onClick={() => removeForm(index)}>
                  Delete prescription
                </button>
              )}
            </div>
          )}
          <FormPaper
            id={`${order.id}-${index}`}
            template={template}
            values={draft.values}
            quotes={draft.quotes}
            hints={draft.hints}
            flags={flags[index]}
            destinations={destinations}
            destinationId={order.destinationId}
            onDestination={onDestination}
            onChange={(name, value) => onChange(index, (d) => editField(d, name, value))}
            suggestions={suggestions}
          />
        </div>
      ))}
      <div style={{ marginTop: 16 }}>
        <DestinationSelector
          destinations={destinations}
          selectedId={order.destinationId}
          onSelect={onDestination}
          label={template.destinationLabel}
        />
      </div>
      <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap", marginTop: 12 }}>
        <button type="button" disabled={!approvable || approved} onClick={onApprove}>
          {approved ? "Approved" : "Approve"}
        </button>
        <button type="button" disabled={!sendable} onClick={onSend}>
          {template.sendLabel}
        </button>
        {!template.printOnSend && (
          <button type="button" disabled={!approved} onClick={() => window.print()}>
            Print
          </button>
        )}
        <button type="button" onClick={onClose}>
          Save for later
        </button>
        <button type="button" onClick={onRemove}>
          Remove order
        </button>
      </div>
      {!approvable && <p style={{ color: "#64748b", fontSize: 12 }}>Resolve all flags to enable Approve.</p>}
      {approvable && !approved && <p style={{ color: "#64748b", fontSize: 12 }}>Editing after approval revokes it.</p>}
    </FormDialog>
  );
}
