// Which patient a session (transcript, summary, review) belongs to.

/** A Patient ID in comparable form: "007" and 7 match, and "" means none. */
export const patientNumber = (id) => (String(id ?? "").trim() ? String(Number(id)) : "");

export const samePatient = (a, b) => patientNumber(a) === patientNumber(b);

/**
 * Why a session must be kept from the selected patient.
 * @param owner the Patient ID the session belongs to; "" if it was started
 *   without one; null if there is no session content
 * @param selected the Patient ID currently entered
 * @returns null (show it), "other" (it is another patient's) or "unassigned"
 *   (the doctor must confirm it is about the selected patient)
 */
export function sessionLock(owner, selected) {
  if (owner === null || samePatient(owner, selected)) return null;
  return patientNumber(owner) ? "other" : "unassigned";
}
