import { BUTTON, MUTED } from "./ui.js";

export default function SentList({ entries, onOpen }) {
  if (entries.length === 0) return <p style={MUTED}>Nothing sent yet.</p>;
  return (
    <ul style={{ listStyle: "none", padding: 0, margin: 0 }}>
      {entries.map((entry) => (
        <li key={entry.id} style={{ marginBottom: 6 }}>
          <button type="button" onClick={() => onOpen(entry)} style={{ ...BUTTON, textAlign: "left" }}>
            {entry.formLabel} · {entry.patient || "Unknown patient"} · {entry.destination} ·{" "}
            {new Date(entry.sentAt).toLocaleString()}
          </button>
        </li>
      ))}
    </ul>
  );
}
