// The orders in progress: each order holds one or more forms of the same type (a
// prescription order can hold several prescriptions), kept with its patient and
// destination, and sent one at a time or together.
import { applyExtraction, approveDraft, canApprove, fieldValue, isApproved, unresolvedFlags } from "./orderDraft.js";
import { destinationsFor } from "./destinations.js";
import { TEMPLATES } from "./templates.js";

let orderSeq = 0;
let sentSeq = 0;

/** Which patient an order belongs to; "" when no chart was loaded. */
export const patientKeyOf = (chart) => (chart?.patientId != null ? String(chart.patientId) : "");

export function createOrder(draft, patientKey) {
  return { id: `order-${++orderSeq}`, patientKey, forms: [draft], destinationId: "" };
}

export function updateOrder(orders, id, change) {
  return orders.map((order) => (order.id === id ? { ...order, ...change(order) } : order));
}

export function removeOrder(orders, id) {
  return orders.filter((order) => order.id !== id);
}

export function ordersFor(orders, patientKey) {
  return orders.filter((order) => order.patientKey === patientKey);
}

export function destinationOf(order, destinations) {
  return destinationsFor(destinations, order.forms[0].formType).find((d) => d.id === order.destinationId) || null;
}

const allApproved = (order) => order.forms.every(isApproved);

export const approveOrder = (order) => ({ forms: order.forms.map(approveDraft) });

export function isReady(order, destinations) {
  return allApproved(order) && !!destinationOf(order, destinations);
}

export function statusOf(order, destinations) {
  const flags = order.forms.reduce((count, draft) => count + unresolvedFlags(draft).length, 0);
  if (flags) return `${flags} item${flags === 1 ? "" : "s"} to fill in`;
  if (!allApproved(order)) return "Needs approval";
  return destinationOf(order, destinations) ? "Ready to send" : "Needs a destination";
}

// A few words telling one order of the same type from another.
export function summaryOf(draft) {
  const { fields, summaryFields, emptySummary } = TEMPLATES[draft.formType];
  const value = (name) => fieldValue(draft, name);
  if (summaryFields) {
    const parts = summaryFields.filter(value).map((name) => {
      const unit = Object.keys(fields).find((other) => fields[other].unitOf === name);
      return [value(name), unit ? value(unit) : ""].join(" ").trim();
    });
    return parts.join(" ") || emptySummary;
  }
  // Ticked tests by name, then those typed one per line.
  const tests = Object.entries(fields)
    .filter(([name, field]) => field.orderable && value(name))
    .flatMap(([name, field]) =>
      field.type === "textarea"
        ? value(name).split("\n").map((line) => line.trim()).filter(Boolean)
        : [field.label.split(" (")[0]]
    );
  return tests.join(", ") || "No tests yet";
}

export const orderSummary = (order) => order.forms.map(summaryOf).join(" · ");

/**
 * Subjects (medicines) already on this patient's other orders of the same type,
 * including each one's name as first heard, so auto-fill picks a different one.
 */
export function otherSubjects(orders, sent, order) {
  const { formType } = order.forms[0];
  const { subjectField } = TEMPLATES[formType];
  if (!subjectField) return [];
  const others = ordersFor(orders, order.patientKey).filter((o) => o.id !== order.id);
  const sentForms = sent.filter((entry) => entry.patientKey === order.patientKey).flatMap((entry) => entry.forms);
  const names = [...others.flatMap((o) => o.forms), ...sentForms]
    .filter((d) => d.formType === formType)
    .flatMap((d) => [d.values[subjectField], d.heardSubject])
    .map((name) => String(name || "").trim())
    .filter(Boolean);
  return [...new Set(names)];
}

// Puts each extracted medicine on the form for that medicine, else on the first
// empty form, else on a new one. A medicine already on another order is skipped.
export function placeExtractions(orders, sent, id, extractions, newDraft) {
  const order = orders.find((o) => o.id === id);
  if (!order) return orders;
  const { subjectField } = TEMPLATES[order.forms[0].formType];
  if (!subjectField) {
    const [first = { values: {} }] = extractions;
    return updateOrder(orders, id, (o) => ({ forms: [applyExtraction(o.forms[0], first)] }));
  }
  const taken = otherSubjects(orders, sent, order).map((name) => name.toLowerCase());
  const forms = [...order.forms];
  for (const extraction of extractions) {
    const name = String(extraction.values?.[subjectField]?.value ?? "").trim().toLowerCase();
    if (!name || taken.includes(name)) continue;
    let index = forms.findIndex((f) => fieldValue(f, subjectField).trim().toLowerCase() === name);
    if (index < 0) index = forms.findIndex((f) => !fieldValue(f, subjectField).trim());
    if (index < 0) index = forms.push(newDraft()) - 1;
    forms[index] = applyExtraction(forms[index], extraction);
  }
  return updateOrder(orders, id, () => ({ forms }));
}

// Sets how many prescriptions an order holds. Forms that already name a medicine are kept.
export function setFormCount(order, count, newDraft) {
  const { subjectField } = TEMPLATES[order.forms[0].formType];
  const used = order.forms.reduce((n, draft, i) => (fieldValue(draft, subjectField) ? i + 1 : n), 0);
  const size = Math.max(count, used, 1);
  const forms = order.forms.slice(0, size);
  while (forms.length < size) forms.push(newDraft());
  return { forms };
}

// Removes one prescription from an order; an order always keeps at least one.
export function removeForm(order, index) {
  return { forms: order.forms.length > 1 ? order.forms.filter((_, i) => i !== index) : order.forms };
}

function sentEntry(order, destination, now) {
  const { formType } = order.forms[0];
  const template = TEMPLATES[formType];
  const patient = template.patientNameFields.map((name) => fieldValue(order.forms[0], name)).filter(Boolean).join(" ");
  return {
    id: `sent-${++sentSeq}`,
    formType,
    formLabel: template.label,
    patient,
    destination: destination.name,
    destinationId: destination.id,
    sentAt: now.toISOString(),
    forms: order.forms.map((draft) => ({
      formType,
      values: { ...draft.values },
      quotes: { ...draft.quotes },
      heardSubject: draft.heardSubject,
    })),
  };
}

/**
 * Sends those of the given orders that are ready; the rest stay in progress.
 * @returns { remaining, sent } where sent are read-only Sent list entries
 */
export function sendOrders(orders, ids, destinations, now = new Date()) {
  const remaining = [];
  const sent = [];
  for (const order of orders) {
    const destination = destinationOf(order, destinations);
    if (ids.includes(order.id) && allApproved(order) && destination) {
      sent.push({ ...sentEntry(order, destination, now), patientKey: order.patientKey });
    } else {
      remaining.push(order);
    }
  }
  return { remaining, sent };
}
