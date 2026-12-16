import { useEffect, useRef } from "react";
import "./forms.css";

// In-page pop-up that holds an order form over a dimmed dashboard. Clicking the
// background does nothing, so a stray click cannot hide a form being filled.
export default function FormDialog({ label, maxWidth, onClose, children }) {
  const dialogRef = useRef(null);

  // Take focus on open so Escape and the keyboard scroll keys act on the dialog.
  useEffect(() => {
    dialogRef.current?.focus();
  }, []);

  return (
    <div className="order-overlay" onKeyDown={(e) => e.key === "Escape" && onClose()}>
      <div
        ref={dialogRef}
        className="order-dialog"
        role="dialog"
        aria-modal="true"
        aria-label={label}
        tabIndex={-1}
        // The paper's width plus the dialog's own padding.
        style={{ maxWidth: maxWidth + 32 }}
      >
        <div className="order-dialog-bar">
          <button type="button" className="order-dialog-close" aria-label="Close form" onClick={onClose}>
            ×
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}
