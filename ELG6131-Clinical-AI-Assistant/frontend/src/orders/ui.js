// Inline styles shared by the Orders components.
export const BUTTON = { padding: "7px 14px", borderRadius: 6, border: "1px solid #cbd5e1", background: "#fff", cursor: "pointer", fontSize: 13 };
export const PRIMARY = { ...BUTTON, background: "#059669", borderColor: "#059669", color: "#fff", fontWeight: 600 };
export const MUTED = { color: "#64748b", fontSize: 13 };
export const SECTION_HEADING = { fontSize: 15, margin: "24px 0 8px" };

export const buttonStyle = (base, disabled) => (disabled ? { ...base, opacity: 0.5, cursor: "not-allowed" } : base);
