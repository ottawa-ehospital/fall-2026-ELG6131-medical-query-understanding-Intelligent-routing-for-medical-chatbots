import FormDialog from "./FormDialog.jsx";
import FormPaper from "./FormPaper.jsx";
import { TEMPLATES } from "./templates.js";

// Sent orders, read-only: one from the Sent list, or a batch just sent.
export default function SentViewer({ entries, onClose }) {
  return (
    <FormDialog
      label="Sent orders"
      maxWidth={Math.max(...entries.map((entry) => TEMPLATES[entry.formType].maxWidth))}
      onClose={onClose}
    >
      {entries.map((entry) => (
        <div key={entry.id}>
          <strong>
            Sent {entry.formLabel} (read-only) — {entry.destination}, {new Date(entry.sentAt).toLocaleString()}
          </strong>
          {entry.forms.map((form, index) => (
            <div key={index} className="order-sheet">
              {entry.forms.length > 1 && <strong>Prescription {index + 1} of {entry.forms.length}</strong>}
              <FormPaper
                id={`${entry.id}-${index}`}
                template={TEMPLATES[entry.formType]}
                values={form.values}
                quotes={form.quotes}
                destinationId={entry.destinationId}
                destinationName={entry.destination}
                readOnly
              />
            </div>
          ))}
        </div>
      ))}
      <div style={{ display: "flex", gap: 8 }}>
        <button type="button" onClick={() => window.print()}>
          {entries.length > 1 ? "Print all" : "Print"}
        </button>
        <button type="button" onClick={onClose}>
          Close
        </button>
      </div>
    </FormDialog>
  );
}
