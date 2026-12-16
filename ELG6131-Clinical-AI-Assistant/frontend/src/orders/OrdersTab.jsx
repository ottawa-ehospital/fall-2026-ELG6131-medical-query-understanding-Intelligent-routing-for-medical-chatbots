import { useState } from "react";
import { flushSync } from "react-dom";
import { FORM_TYPES, startDraft } from "./orderDraft.js";
import { createOrder, updateOrder, removeOrder, ordersFor, patientKeyOf, isReady, otherSubjects, approveOrder, placeExtractions, removeForm, setFormCount, sendOrders } from "./ordersInProgress.js";
import { extractOrder, autofillAvailability } from "./extraction.js";
import { SAMPLE_TRANSCRIPT } from "./sampleTranscript.js";
import { TEMPLATES } from "./templates.js";
import { useReferenceData } from "./useReferenceData.js";
import OrderList from "./OrderList.jsx";
import OrderEditor from "./OrderEditor.jsx";
import SentList from "./SentList.jsx";
import SentViewer from "./SentViewer.jsx";
import { BUTTON, PRIMARY, MUTED, SECTION_HEADING, buttonStyle } from "./ui.js";

export const ORDERS_TAB = {
  label: "Orders",
  desc: "Auto-filled order forms (prototype)",
  color: "#059669",
  lightBg: "#ecfdf5",
};

export default function OrdersTab({
  chart,
  login = null,
  transcript = "",
  // The Patient ID the transcript was recorded under; "" if none was entered.
  transcriptPatientId = "",
  onAssignTranscript,
  extract = extractOrder,
}) {
  const [orders, setOrders] = useState([]);
  const [openId, setOpenId] = useState(null);
  const [choosing, setChoosing] = useState(false);
  const [useSample, setUseSample] = useState(false);
  const [sampleText, setSampleText] = useState(SAMPLE_TRANSCRIPT);
  const [sent, setSent] = useState([]);
  // The sent entries shown read-only in the pop-up: one, or a batch just sent.
  const [viewing, setViewing] = useState(null);
  const [extractingIds, setExtractingIds] = useState([]);
  // The order whose last auto-fill changed nothing.
  const [unfilledId, setUnfilledId] = useState(null);
  // The orders whose last auto-fill failed.
  const [failedIds, setFailedIds] = useState([]);
  const { destinations, medicineNames, clinician, loadingClinician } = useReferenceData(login);

  const patientKey = patientKeyOf(chart);
  const mine = ordersFor(orders, patientKey);
  const elsewhere = orders.length - mine.length;
  // An order being auto-filled is about to change, so it cannot be sent.
  const readyIds = mine.filter((o) => isReady(o, destinations) && !extractingIds.includes(o.id)).map((o) => o.id);
  const order = mine.find((o) => o.id === openId) || null;

  const activeTranscript = useSample ? sampleText : transcript;
  // The sample is synthetic, so it is not tied to any patient.
  const autofill = autofillAvailability(
    activeTranscript,
    useSample ? undefined : { recordedFor: transcriptPatientId, orderFor: order?.patientKey ?? patientKey }
  );

  const open = (id) => {
    setViewing(null);
    setUnfilledId(null);
    setOpenId(id);
  };

  const startNew = (formType) => {
    const created = createOrder(startDraft(formType, chart, clinician), patientKey);
    setOrders((latest) => [...latest, created]);
    setChoosing(false);
    open(created.id);
  };

  const remove = (id) => {
    setOrders((latest) => removeOrder(latest, id));
    if (id === openId) setOpenId(null);
  };

  const send = (ids) => {
    const result = sendOrders(orders, ids, destinations);
    if (result.sent.length === 0) return;
    const print = result.sent.some((entry) => TEMPLATES[entry.formType].printOnSend);
    // Render the sent forms before printing so the print dialog shows them.
    flushSync(() => {
      setOrders(result.remaining);
      setSent([...result.sent, ...sent]);
      if (ids.includes(openId)) setOpenId(null);
      if (print) setViewing(result.sent);
    });
    if (print) window.print();
  };

  const handleAutofill = async () => {
    if (!order || !autofill.enabled || extractingIds.includes(order.id)) return;
    const { id } = order;
    setExtractingIds((ids) => [...ids, id]);
    setUnfilledId(null);
    setFailedIds((ids) => ids.filter((other) => other !== id));
    try {
      const { orders: extractions } = await extract(activeTranscript, order.forms[0].formType, otherSubjects(orders, sent, order));
      // Applies to the order asked for, even if it was closed meanwhile.
      setOrders((latest) => {
        const next = placeExtractions(latest, sent, id, extractions, () => startDraft(order.forms[0].formType, chart, clinician));
        const formsOf = (list) => list.find((o) => o.id === id)?.forms ?? [];
        const before = formsOf(latest);
        const after = formsOf(next);
        if (after.length === before.length && after.every((draft, i) => draft === before[i])) setUnfilledId(id);
        return next;
      });
    } catch (err) {
      console.error("Autofill failed:", err);
      setFailedIds((ids) => [...ids, id]);
    } finally {
      setExtractingIds((ids) => ids.filter((other) => other !== id));
    }
  };

  return (
    <div style={{ height: "100%", overflowY: "auto", width: "100%" }}>
      <div style={{ padding: 24, maxWidth: 960, margin: "0 auto", width: "100%", boxSizing: "border-box" }}>
        <h2 style={{ fontSize: 18, margin: "0 0 8px" }}>Orders</h2>

        <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
          <button type="button" aria-expanded={choosing} onClick={() => setChoosing(!choosing)} style={PRIMARY}>
            + New order
          </button>
          {choosing &&
            FORM_TYPES.map((t) => (
              <button
                key={t.key}
                type="button"
                disabled={loadingClinician}
                onClick={() => startNew(t.key)}
                style={buttonStyle(BUTTON, loadingClinician)}
              >
                {t.label}
              </button>
            ))}
        </div>

        {!chart && <p style={MUTED}>No chart loaded — patient fields will be empty and flagged.</p>}

        <label style={{ display: "block", fontSize: 13, marginTop: 10 }}>
          <input type="checkbox" checked={useSample} onChange={(e) => setUseSample(e.target.checked)} /> Use sample
          transcript (no live session needed)
        </label>
        {useSample && (
          <textarea
            aria-label="Sample transcript text"
            value={sampleText}
            onChange={(e) => setSampleText(e.target.value)}
            rows={6}
            style={{ display: "block", width: "100%", boxSizing: "border-box", marginTop: 6, fontSize: 13, fontFamily: "inherit" }}
          />
        )}

        <h3 style={SECTION_HEADING}>In progress{chart?.displayName ? ` — ${chart.displayName}` : ""}</h3>
        <OrderList
          orders={mine}
          destinations={destinations}
          readyIds={readyIds}
          extractingIds={extractingIds}
          onOpen={open}
          onRemove={remove}
          onSendAll={() => send(readyIds)}
        />
        {elsewhere > 0 && (
          <p style={MUTED}>
            {elsewhere} order{elsewhere === 1 ? " is" : "s are"} in progress under another patient ID or with no chart
            loaded. Load that chart to see {elsewhere === 1 ? "it" : "them"}.
          </p>
        )}

        <h3 style={SECTION_HEADING}>Sent</h3>
        <SentList entries={sent} onOpen={(entry) => setViewing([entry])} />

        {order && !viewing && (
          <OrderEditor
            // A fresh dialog per order, so it takes focus again.
            key={order.id}
            order={order}
            destinations={destinations}
            suggestions={{
              medicines: medicineNames,
              diagnoses: (chart?.diagnoses || []).map((d) => d.description).filter(Boolean),
            }}
            autofill={autofill}
            extracting={extractingIds.includes(order.id)}
            unfilled={unfilledId === order.id}
            failed={failedIds.includes(order.id)}
            sendable={readyIds.includes(order.id)}
            onAutofill={handleAutofill}
            onAssignTranscript={() => onAssignTranscript?.(order.patientKey)}
            onChange={(index, change) =>
              setOrders((latest) =>
                updateOrder(latest, order.id, (o) => ({ forms: o.forms.map((draft, i) => (i === index ? change(draft) : draft)) }))
              )
            }
            onApprove={() => setOrders((latest) => updateOrder(latest, order.id, approveOrder))}
            onRemoveForm={(index) => setOrders((latest) => updateOrder(latest, order.id, (o) => removeForm(o, index)))}
            onCount={(count) =>
              setOrders((latest) =>
                updateOrder(latest, order.id, (o) => setFormCount(o, count, () => startDraft(o.forms[0].formType, chart, clinician)))
              )
            }
            onDestination={(destinationId) => setOrders((latest) => updateOrder(latest, order.id, () => ({ destinationId })))}
            onSend={() => send([order.id])}
            onRemove={() => remove(order.id)}
            onClose={() => setOpenId(null)}
          />
        )}

        {viewing && (
          // Keyed so each set of orders gets a freshly focused dialog.
          <SentViewer key={viewing.map((entry) => entry.id).join()} entries={viewing} onClose={() => setViewing(null)} />
        )}
      </div>
    </div>
  );
}
