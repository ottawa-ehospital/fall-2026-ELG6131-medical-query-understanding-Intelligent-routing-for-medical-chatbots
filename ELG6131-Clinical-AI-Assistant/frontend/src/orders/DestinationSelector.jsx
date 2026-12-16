import { useState } from "react";
import EmbeddedDestinationMap from "./embeddedDestinationMap.jsx";

export default function DestinationSelector({ destinations, selectedId, onSelect, label }) {
  const [searchTerm, setSearchTerm] = useState("");

  const filtered = destinations.filter((d) =>
    d.name.toLowerCase().includes(searchTerm.toLowerCase()) ||
    d.address.toLowerCase().includes(searchTerm.toLowerCase())
  );

  const selectedDest = destinations.find((d) => d.id === selectedId);

  return (
    <div style={{ marginTop: 12 }}>
      <label style={{ display: "block", marginBottom: 8, fontSize: 13, fontWeight: 600 }}>
        Select {label}
      </label>

      <EmbeddedDestinationMap destinations={filtered} selectedId={selectedId} onSelect={onSelect} />

      <div style={{ display: "flex", gap: 16 }}>
        <div style={{ flex: "1 1 300px" }}>
          <input
            type="text"
            placeholder="Search destinations..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            style={{ width: "100%", padding: "8px 12px", marginBottom: 8, border: "1px solid #cbd5e1", borderRadius: 6, fontSize: 13 }}
          />
          <div style={{ border: "1px solid #e2e8f0", borderRadius: 6, maxHeight: 250, overflowY: "auto", backgroundColor: "#f8fafc" }}>
            {filtered.length === 0 ? (
              <div style={{ padding: 12, color: "#64748b", fontSize: 13 }}>No destinations found</div>
            ) : (
              filtered.map((d) => (
                <button
                  key={d.id}
                  onClick={() => onSelect(d.id)}
                  style={{
                    display: "block",
                    width: "100%",
                    padding: 10,
                    textAlign: "left",
                    border: "none",
                    borderBottom: "1px solid #e2e8f0",
                    background: selectedId === d.id ? "#dbeafe" : "transparent",
                    cursor: "pointer",
                    fontSize: 12,
                  }}
                >
                  <strong>{d.name}</strong>
                  <div style={{ fontSize: 11, color: "#64748b", marginTop: 2 }}>
                    {d.address}
                  </div>
                </button>
              ))
            )}
          </div>
        </div>

        {selectedDest && (
          <div style={{ flex: "1 1 300px" }}>
            <div style={{ padding: 12, background: "#f0fdf4", borderRadius: 6, border: "1px solid #86efac", fontSize: 13 }}>
              <strong style={{ color: "#15803d" }}>Selected</strong>
              <p style={{ margin: "8px 0 4px", fontWeight: 600, fontSize: 13 }}>{selectedDest.name}</p>
              <p style={{ margin: "4px 0", color: "#64748b", fontSize: 12 }}>{selectedDest.address}</p>
              {selectedDest.phone && <p style={{ margin: "4px 0", color: "#64748b", fontSize: 12 }}>📞 {selectedDest.phone}</p>}
              {selectedDest.email && <p style={{ margin: "4px 0", color: "#64748b", fontSize: 12 }}>✉️ {selectedDest.email}</p>}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
