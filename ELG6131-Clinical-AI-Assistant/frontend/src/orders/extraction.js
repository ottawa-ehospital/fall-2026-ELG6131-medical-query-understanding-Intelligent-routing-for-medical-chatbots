// LLM-based order extraction via backend API
// Calls POST /api/chat/extract-order endpoint for intelligent, context-aware extraction

import { patientNumber } from "../sessionPatient.js";
import { BASE_URL } from "../constants.js";

/**
 * Extract order fields from transcript using LLM.
 * Calls backend /extract-order endpoint.
 * @param exclude medicines already on other prescriptions, to be skipped
 * @returns { orders: { values: { <fieldName>: { value, quote } } }[] }
 * @throws if the backend cannot be reached or reports an error
 */
export async function extractOrder(transcript, formType, exclude = []) {
  if (!transcript || !transcript.trim()) {
    return { orders: [] };
  }

  const response = await fetch(`${BASE_URL}/api/chat/extract-order`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ transcript, formType, ...(exclude.length && { exclude }) }),
  });

  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw new Error(body.error || `Extraction failed (${response.status})`);
  }

  return response.json();
}

/**
 * Whether Auto-fill may use a transcript.
 * @param patients { recordedFor, orderFor } Patient IDs; omit for a transcript
 *   that belongs to nobody (the sample).
 * @returns { enabled, reason, assignable } `assignable` means the doctor may
 *   confirm that a recording made without a Patient ID is about this patient.
 */
export function autofillAvailability(transcript, patients) {
  const blocked = (reason, assignable = false) => ({ enabled: false, reason, assignable });
  if (!transcript || !transcript.trim()) {
    return blocked("No Passive Listen transcript yet. Record a conversation in Passive Listen, or use the sample transcript.");
  }
  if (patients) {
    const recordedFor = patientNumber(patients.recordedFor);
    const orderFor = patientNumber(patients.orderFor);
    if (recordedFor !== orderFor) {
      if (!recordedFor) return blocked("This recording was made with no Patient ID entered.", true);
      return blocked(
        orderFor
          ? `This recording is for patient ID ${recordedFor}, not patient ID ${orderFor}. Record a new conversation for this order.`
          : `This recording is for patient ID ${recordedFor}, but this order was started without a loaded chart. Load the patient's chart and start a new order.`
      );
    }
  }
  return { enabled: true, reason: "", assignable: false };
}
