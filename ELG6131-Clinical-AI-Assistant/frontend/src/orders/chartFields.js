// How chart-sourced template fields get their values from the loaded chart
// context and the requisitioning clinician's record.

// Words that start a surname written in several parts ("Van Dyke", "de la Cruz").
const SURNAME_PARTICLES = new Set([
  "al", "bin", "da", "das", "de", "del", "della", "den", "der", "di", "dos", "du",
  "el", "ibn", "la", "le", "san", "st", "st.", "ten", "ter", "van", "von",
]);
const SUFFIXES = new Set(["jr", "jr.", "sr", "sr.", "ii", "iii", "iv"]);

/**
 * First, middle and last name from a single display name. A surname particle
 * after the first name starts the last name, and a suffix stays with it. Some
 * names (two surnames without a particle) cannot be split reliably.
 */
export function splitName(displayName) {
  const words = String(displayName || "").trim().split(/\s+/).filter(Boolean);
  if (words.length < 2) return { first: words[0] || "", middle: "", last: "" };
  let end = words.length - 1;
  if (end > 1 && SUFFIXES.has(words[end].toLowerCase())) end -= 1;
  const particle = words.findIndex((w, i) => i > 0 && i < end && SURNAME_PARTICLES.has(w.toLowerCase()));
  const lastStart = particle === -1 ? end : particle;
  return { first: words[0], middle: words.slice(1, lastStart).join(" "), last: words.slice(lastStart).join(" ") };
}

// The chart's own name parts when its database stores them, else a split.
const nameParts = (chart) => (chart.nameParts?.last ? chart.nameParts : splitName(chart.displayName));

/** True when the name fields are a guess worth checking: three or more words, split by us. */
function nameSplitIsGuess(chart) {
  return !chart?.nameParts?.last && String(chart?.displayName || "").trim().split(/\s+/).length > 2;
}

const sexCode = (gender) => {
  const initial = String(gender || "").trim().charAt(0).toUpperCase();
  return initial === "F" || initial === "M" ? initial : "";
};

const provinceOf = (address) => /,\s*(AB|BC|MB|NB|NL|NS|NT|NU|ON|PE|QC|SK|YT)\b/.exec(address || "")?.[1] || "";

/** Notes under pre-filled fields the doctor should check, keyed by field name. */
export function chartHints(chart) {
  return nameSplitIsGuess(chart)
    ? { patientLastName: "Split from the full name — check against the health card." }
    : {};
}

export const CHART_FIELDS = {
  patientName: (chart) => chart.displayName,
  patientId: (chart) => (chart.patientId != null ? String(chart.patientId) : ""),
  allergies: (chart) =>
    (chart.allergies || [])
      .map((a) => (a.severity ? `${a.name} (${a.severity})` : a.name))
      .join("; "),
  currentMedications: (chart) =>
    (chart.prescriptions || [])
      .map((rx) => [rx.description, rx.dose, rx.frequency].filter(Boolean).join(" "))
      .join("; "),
  patientFirstName: (chart) => nameParts(chart).first,
  patientMiddleName: (chart) => nameParts(chart).middle,
  patientLastName: (chart) => nameParts(chart).last,
  healthNumber: (chart) => chart.demographics?.healthNumber,
  sex: (chart) => sexCode(chart.demographics?.gender),
  dateOfBirth: (chart) => chart.demographics?.dateOfBirth,
  province: (chart) => provinceOf(chart.demographics?.address),
  patientPhone: (chart) => chart.demographics?.phone,
  patientAddress: (chart) => chart.demographics?.address,
  clinicianName: (_chart, clinician) => clinician.name,
  clinicianAddress: (_chart, clinician) => clinician.address,
  cpsoNumber: (_chart, clinician) => clinician.licenseNumber,
};
