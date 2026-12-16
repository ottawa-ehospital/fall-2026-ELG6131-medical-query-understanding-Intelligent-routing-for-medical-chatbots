// Shown while the session on screen must be kept from the selected patient.
export default function SessionLockNotice({ lock, owner, selected, onReturn, onAssign, onDiscard }) {
  return (
    <div className="session-lock-notice" role="alertdialog" aria-label="Session hidden">
      {lock === "other" ? (
        <>
          <strong>This session belongs to another patient.</strong>
          <p>
            It was started for patient ID {owner} and is hidden while{" "}
            {selected ? `patient ID ${selected}` : "no Patient ID"} is selected. Nothing can be generated or saved
            from it.
          </p>
          <button type="button" className="btn-primary" onClick={onReturn}>
            Return to patient ID {owner}
          </button>
        </>
      ) : (
        <>
          <strong>This session was started without a Patient ID.</strong>
          <p>Confirm it is about patient ID {selected} before viewing or saving it.</p>
          <button type="button" className="btn-primary" onClick={onAssign}>
            It is about patient ID {selected}
          </button>
        </>
      )}
      <button type="button" className="btn-secondary" onClick={onDiscard}>
        Discard session
      </button>
    </div>
  );
}
