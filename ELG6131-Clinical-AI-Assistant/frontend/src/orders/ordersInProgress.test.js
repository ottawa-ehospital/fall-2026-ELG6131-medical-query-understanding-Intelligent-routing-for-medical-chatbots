import { describe, it, expect } from "vitest";
import {
  createOrder,
  updateOrder,
  removeOrder,
  ordersFor,
  patientKeyOf,
  statusOf,
  summaryOf,
  orderSummary,
  otherSubjects,
  placeExtractions,
  setFormCount,
  isReady,
  sendOrders,
} from "./ordersInProgress.js";
import { startDraft, editField, approveDraft } from "./orderDraft.js";

const chart = { displayName: "Jane Roe", patientId: 42 };
const destinations = [
  { id: 1, kind: "pharmacy", name: "Pharmacy A" },
  { id: 1, kind: "lab", name: "Lab A" },
];

const filled = (formType, values) =>
  Object.entries(values).reduce((d, [name, value]) => editField(d, name, value), startDraft(formType, chart));
const rx = (medicine) => filled("prescription", { diagnosis: "Pharyngitis", medicine });
const newRx = () => startDraft("prescription", chart);
const lab = () => filled("bloodTest", { cbc: "yes" });
const ready = (draft, patientKey = "42") => ({ ...createOrder(approveDraft(draft), patientKey), destinationId: 1 });
const medicine = (name) => ({ values: { medicine: { value: name, quote: "q" } } });
const medicines = (order) => order.forms.map((draft) => draft.values.medicine);

describe("orders in progress", () => {
  it("holds several orders of each type, each with its own identity", () => {
    const orders = [createOrder(rx("A"), "42"), createOrder(rx("B"), "42"), createOrder(lab(), "42")];
    expect(new Set(orders.map((o) => o.id)).size).toBe(3);
  });

  it("lists only the loaded patient's orders", () => {
    const orders = [createOrder(rx("A"), "42"), createOrder(rx("B"), "7"), createOrder(rx("C"), "")];
    expect(ordersFor(orders, patientKeyOf(chart)).map((o) => medicines(o))).toEqual([["A"]]);
    expect(ordersFor(orders, patientKeyOf(null)).map((o) => medicines(o))).toEqual([["C"]]);
  });

  it("changes or removes one order without touching the others", () => {
    const [a, b] = [createOrder(rx("A"), "42"), createOrder(rx("B"), "42")];
    const changed = updateOrder([a, b], b.id, () => ({ destinationId: 1 }));
    expect(changed.map((o) => o.destinationId)).toEqual(["", 1]);
    expect(removeOrder(changed, a.id).map((o) => o.id)).toEqual([b.id]);
  });

  it("fills only the order auto-fill was asked for", () => {
    const [a, b] = [createOrder(newRx(), "42"), createOrder(newRx(), "42")];
    const orders = placeExtractions([a, b], [], b.id, [medicine("Ibuprofen")], newRx);
    expect(orders.map(medicines)).toEqual([[""], ["Ibuprofen"]]);
  });

  it("does not fill a medicine that is already on another prescription", () => {
    const [a, b] = [createOrder(rx("Amoxicillin"), "42"), createOrder(newRx(), "42")];
    const orders = placeExtractions([a, b], [], b.id, [medicine("amoxicillin")], newRx);
    expect(orders[1]).toEqual(b);
  });

  it("reports what each order still needs", () => {
    const empty = createOrder(newRx(), "42");
    expect(statusOf(empty, destinations)).toBe("2 items to fill in");
    expect(statusOf(createOrder(rx("A"), "42"), destinations)).toBe("Needs approval");
    expect(statusOf(createOrder(approveDraft(rx("A")), "42"), destinations)).toBe("Needs a destination");
    expect(statusOf(ready(rx("A")), destinations)).toBe("Ready to send");
  });

  it("needs every prescription approved before the order is ready", () => {
    const order = { ...createOrder(approveDraft(rx("A")), "42"), forms: [approveDraft(rx("A")), rx("B")] };
    expect(statusOf(order, destinations)).toBe("Needs approval");
    expect(isReady(order, destinations)).toBe(false);
  });

  it("summarises orders so they can be told apart", () => {
    expect(summaryOf(filled("prescription", { medicine: "Amoxicillin", dose: "500", doseUnit: "mg" }))).toBe("Amoxicillin 500 mg");
    expect(summaryOf(filled("bloodTest", { creatinine: "yes", otherTests: "Ferritin\nTSH" }))).toBe("Creatinine, Ferritin, TSH");
    expect(summaryOf(startDraft("bloodTest", chart))).toBe("No tests yet");
    expect(orderSummary({ forms: [rx("Amoxicillin"), rx("Ibuprofen")] })).toBe("Amoxicillin · Ibuprofen");
  });

  it("names the medicines on the same patient's other prescriptions", () => {
    const current = createOrder(newRx(), "42");
    const orders = [current, createOrder(rx("Amoxicillin"), "42"), createOrder(rx("Other patient"), "7")];
    const sent = [{ patientKey: "42", forms: [{ formType: "prescription", values: { medicine: "Ibuprofen" } }] }];
    expect(otherSubjects(orders, sent, current)).toEqual(["Amoxicillin", "Ibuprofen"]);
  });

  it("still skips a medicine the doctor renamed on another form", () => {
    const heard = medicine("amoxicillin");
    const [a, b] = [createOrder(newRx(), "42"), createOrder(newRx(), "42")];
    let orders = placeExtractions([a, b], [], a.id, [heard], newRx);
    orders = updateOrder(orders, a.id, (o) => ({ forms: o.forms.map((d) => editField(d, "medicine", "Amoxil 500")) }));
    expect(otherSubjects(orders, [], b)).toEqual(["Amoxil 500", "amoxicillin"]);
    expect(placeExtractions(orders, [], b.id, [heard], newRx)[1]).toEqual(b);
  });

  it("remembers the heard name after the renamed order is sent", () => {
    const order = createOrder(newRx(), "42");
    const [filledOrder] = placeExtractions([order], [], order.id, [medicine("amoxicillin")], newRx);
    const renamed = editField(editField(filledOrder.forms[0], "medicine", "Amoxil"), "diagnosis", "Pharyngitis");
    const { sent } = sendOrders([{ ...filledOrder, forms: [approveDraft(renamed)], destinationId: 1 }], [order.id], destinations);
    expect(otherSubjects([], sent, createOrder(newRx(), "42"))).toContain("amoxicillin");
  });

  it("has no subjects to skip for a laboratory requisition", () => {
    const current = createOrder(startDraft("bloodTest", chart), "42");
    expect(otherSubjects([current, createOrder(lab(), "42")], [], current)).toEqual([]);
  });
});

describe("prescriptions in one order", () => {
  it("puts each extracted medicine on its own prescription", () => {
    const current = createOrder(newRx(), "42");
    const [order] = placeExtractions([current], [], current.id, [medicine("lisinopril"), medicine("melatonin"), medicine("atorvastatin")], newRx);
    expect(medicines(order)).toEqual(["lisinopril", "melatonin", "atorvastatin"]);
    expect(order.id).toBe(current.id);
  });

  it("leaves out a medicine already on another prescription order", () => {
    const [current, other] = [createOrder(newRx(), "42"), createOrder(rx("lisinopril"), "42")];
    const [order] = placeExtractions([current, other], [], current.id, [medicine("Lisinopril"), medicine("melatonin")], newRx);
    expect(medicines(order)).toEqual(["melatonin"]);
  });

  it("keeps a prescription already naming the medicine and adds the others", () => {
    const current = createOrder(rx("lisinopril"), "42");
    const [order] = placeExtractions([current], [], current.id, [medicine("lisinopril"), medicine("melatonin")], newRx);
    expect(medicines(order)).toEqual(["lisinopril", "melatonin"]);
  });

  it("fills empty prescriptions before adding new ones", () => {
    const current = { ...createOrder(newRx(), "42"), forms: [newRx(), rx("A")] };
    const [order] = placeExtractions([current], [], current.id, [medicine("B"), medicine("C")], newRx);
    expect(medicines(order)).toEqual(["B", "A", "C"]);
  });

  it("adds nothing when the transcript has no medicine", () => {
    const current = createOrder(newRx(), "42");
    expect(placeExtractions([current], [], current.id, [], newRx)).toEqual([current]);
  });

  it("never creates extra laboratory requisitions", () => {
    const current = createOrder(startDraft("bloodTest", chart), "42");
    const cbc = { values: { cbc: { value: "yes", quote: "q" } } };
    const [order] = placeExtractions([current], [], current.id, [cbc, cbc], () => startDraft("bloodTest", chart));
    expect(order.forms).toHaveLength(1);
    expect(order.forms[0].values.cbc).toBe("yes");
  });

  it("adds blank prescriptions up to the count", () => {
    const order = setFormCount(createOrder(rx("A"), "42"), 3, newRx);
    expect(medicines(order)).toEqual(["A", "", ""]);
  });

  it("keeps prescriptions that name a medicine when the count drops", () => {
    const order = { ...createOrder(rx("A"), "42"), forms: [rx("A"), newRx(), rx("B")] };
    expect(setFormCount(order, 1, newRx).forms).toHaveLength(3);
  });

  it("drops empty prescriptions at the end when the count drops", () => {
    const order = { ...createOrder(rx("A"), "42"), forms: [rx("A"), newRx(), newRx()] };
    expect(setFormCount(order, 1, newRx).forms).toHaveLength(1);
  });
});

describe("sending several orders at once", () => {
  it("sends every ready order and keeps the rest", () => {
    const a = ready(rx("A"));
    const b = ready(lab());
    const unapproved = { ...createOrder(rx("C"), "42"), destinationId: 1 };
    const orders = [a, b, unapproved];
    const { remaining, sent } = sendOrders(orders, orders.map((o) => o.id), destinations);
    expect(sent.map((e) => e.destination)).toEqual(["Pharmacy A", "Lab A"]);
    expect(sent.every((e) => e.patientKey === "42")).toBe(true);
    expect(remaining).toEqual([unapproved]);
  });

  it("sends only the orders asked for", () => {
    const [a, b] = [ready(rx("A")), ready(rx("B"))];
    const { remaining, sent } = sendOrders([a, b], [b.id], destinations);
    expect(sent.map((e) => e.forms[0].values.medicine)).toEqual(["B"]);
    expect(remaining).toEqual([a]);
  });

  it("sends all the prescriptions on an order together, to one destination", () => {
    const order = { ...ready(rx("A")), forms: [approveDraft(rx("A")), approveDraft(rx("B"))] };
    const { sent } = sendOrders([order], [order.id], destinations);
    expect(sent).toHaveLength(1);
    expect(sent[0].destination).toBe("Pharmacy A");
    expect(sent[0].forms.map((f) => f.values.medicine)).toEqual(["A", "B"]);
  });

  it("does not send an order with an unapproved prescription", () => {
    const order = { ...createOrder(rx("A"), "42"), forms: [approveDraft(rx("A")), rx("B")], destinationId: 1 };
    const { remaining, sent } = sendOrders([order], [order.id], destinations);
    expect(sent).toEqual([]);
    expect(remaining).toEqual([order]);
  });

  it("does not count an order without a destination as ready", () => {
    expect(isReady(createOrder(approveDraft(rx("A")), "42"), destinations)).toBe(false);
  });
});
