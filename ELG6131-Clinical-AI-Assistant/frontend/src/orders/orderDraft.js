import { TEMPLATES } from "./templates.js";
import { CHART_FIELDS, chartHints } from "./chartFields.js";

export const FORM_TYPES = Object.values(TEMPLATES).map(({ key, label }) => ({ key, label }));

const present = (value) => typeof value === "string" && value.trim() !== "";

const templateOf = (draft) => TEMPLATES[draft.formType];

// Every mutation goes through here so that any edit revokes approval.
const edited = (draft, changes) => ({ ...draft, ...changes, approved: false });

const pad = (n) => String(n).padStart(2, "0");
const timestamp = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;

export function startDraft(formType, chart, clinician, now = new Date()) {
  const template = TEMPLATES[formType];
  if (!template) throw new Error(`Unknown form type: ${formType}`);
  const values = {};
  for (const [name, field] of Object.entries(template.fields)) {
    if (field.type === "destination") continue;
    const fromChart = field.source === "chart" ? CHART_FIELDS[name]?.(chart || {}, clinician || {}) : "";
    const fallback = field.default === "now" ? timestamp(now) : field.default;
    values[name] = String(fromChart || fallback || "");
  }
  // Notes under a field asking the doctor to check a pre-filled value.
  const hints = Object.fromEntries(Object.entries(chartHints(chart)).filter(([name]) => template.fields[name]));
  // `heardSubject` is the subject as auto-fill heard it, kept if the doctor renames it.
  return { formType, values, quotes: {}, hints, heardSubject: "", approved: false };
}

export function editField(draft, name, value) {
  const { [name]: _quote, ...quotes } = draft.quotes;
  const { [name]: _hint, ...hints } = draft.hints;
  return edited(draft, { values: { ...draft.values, [name]: value }, quotes, hints });
}

// Turns an extracted string into a value the field can hold, or "" if it cannot.
function coerce(field, raw) {
  const value = String(raw ?? "").trim();
  if (!value) return "";
  if (field.type === "checkbox") return ["yes", "true"].includes(value.toLowerCase()) ? "yes" : "";
  if (field.options) {
    const wanted = value.toLowerCase();
    // Also accept the singular of a plural option ("week" for "Weeks").
    const matches = (text) => [wanted, `${wanted}s`].includes(text.toLowerCase());
    return field.options.find((o) => matches(o.value) || matches(o.label))?.value || "";
  }
  return value;
}

const sameText = (a, b) => String(a).trim().toLowerCase() === String(b).trim().toLowerCase();

// A value the doctor typed or changed: present, with no quote, and not a default.
const typed = (draft, name, field) =>
  present(draft.values[name]) && !draft.quotes[name] && draft.values[name] !== field.default;

// Applies an extractOrder result. Only transcript-sourced fields are filled, and
// never over what the doctor typed, so extraction cannot overwrite chart data,
// corrections or invent fields. A result about a different subject (another
// medicine) is ignored entirely. Returns the same draft when nothing changes.
export function applyExtraction(draft, result) {
  const { fields, subjectField } = templateOf(draft);
  if (subjectField) {
    const current = draft.values[subjectField];
    const heardSubject = String(result.values?.[subjectField]?.value ?? "");
    if (present(current) && present(heardSubject) && !sameText(current, heardSubject)) return draft;
  }
  const values = { ...draft.values };
  const quotes = { ...draft.quotes };
  const filled = [];
  for (const [name, field] of Object.entries(fields)) {
    if (field.source !== "transcript" || typed(draft, name, field)) continue;
    const extracted = result.values?.[name];
    const value = coerce(field, extracted?.value);
    if (!value) continue;
    values[name] = value;
    quotes[name] = extracted.quote || "";
    filled.push(name);
  }
  // A heard amount must not pick up a default unit nobody said.
  for (const [name, field] of Object.entries(fields)) {
    if (field.unitOf && filled.includes(field.unitOf) && !filled.includes(name) && values[name] === field.default) {
      values[name] = "";
    }
  }
  const changed = Object.keys(values).some((name) => values[name] !== draft.values[name]);
  const heardSubject = filled.includes(subjectField) ? values[subjectField] : draft.heardSubject;
  return changed ? edited(draft, { values, quotes, heardSubject }) : draft;
}

export function fieldQuote(draft, name) {
  return draft.quotes[name] ?? "";
}

export function fieldValue(draft, name) {
  return draft.values[name] ?? "";
}

// Flag keys: a required field is flagged by its name, and a form that needs at
// least one test but has none as "orderables".
export function unresolvedFlags(draft) {
  const template = templateOf(draft);
  const fields = Object.entries(template.fields);
  const flags = fields.filter(([name, f]) => f.required && !present(draft.values[name])).map(([name]) => name);
  if (template.requiresOneOrderable && !fields.some(([name, f]) => f.orderable && present(draft.values[name]))) {
    flags.push("orderables");
  }
  return flags;
}

export function canApprove(draft) {
  return unresolvedFlags(draft).length === 0;
}

export function approveDraft(draft) {
  return canApprove(draft) ? { ...draft, approved: true } : draft;
}

export function isApproved(draft) {
  return draft.approved === true;
}
