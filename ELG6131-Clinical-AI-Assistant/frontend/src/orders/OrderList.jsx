import { destinationOf, isReady, orderSummary, statusOf } from "./ordersInProgress.js";
import { TEMPLATES } from "./templates.js";
import { BUTTON, PRIMARY, MUTED, buttonStyle } from "./ui.js";

// The loaded patient's orders in progress.
export default function OrderList({ orders, destinations, readyIds, extractingIds, onOpen, onRemove, onSendAll }) {
  if (orders.length === 0) return <p style={MUTED}>No orders in progress. Use “New order” to start one.</p>;
  const none = readyIds.length === 0;
  return (
    <>
      <ul style={{ listStyle: "none", padding: 0, margin: 0 }}>
        {orders.map((order) => {
          const destination = destinationOf(order, destinations);
          return (
            <li key={order.id} style={{ display: "flex", gap: 8, marginBottom: 8 }}>
              <button
                type="button"
                className="order-row"
                onClick={() => onOpen(order.id)}
                style={{ ...BUTTON, flex: 1, textAlign: "left", padding: "10px 14px" }}
              >
                <strong>{TEMPLATES[order.forms[0].formType].label}</strong> · {orderSummary(order)}
                <span style={{ display: "block", marginTop: 2, color: isReady(order, destinations) ? "#047857" : "#b45309" }}>
                  {extractingIds.includes(order.id) ? "Auto-filling..." : statusOf(order, destinations)}
                  {destination ? ` · ${destination.name}` : ""}
                </span>
              </button>
              <button type="button" onClick={() => onRemove(order.id)} style={BUTTON}>
                Remove
              </button>
            </li>
          );
        })}
      </ul>
      <button type="button" disabled={none} onClick={onSendAll} style={buttonStyle(PRIMARY, none)}>
        Send all ready ({readyIds.length})
      </button>
      <p style={{ ...MUTED, fontSize: 12, marginTop: 4 }}>An order is ready once it is approved and has a destination.</p>
    </>
  );
}
