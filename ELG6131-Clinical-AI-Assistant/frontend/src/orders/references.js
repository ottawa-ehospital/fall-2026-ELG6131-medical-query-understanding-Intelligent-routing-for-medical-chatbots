// Reference data used to fill order forms, read from the course database.
import { fetchTableRows } from "./courseTables.js";

async function rowsOrNone(table) {
  try {
    return await fetchTableRows(table);
  } catch (error) {
    console.error(`Failed to load ${table}:`, error);
    return [];
  }
}

export async function loadMedicineNames() {
  const rows = await rowsOrNone("medicines");
  return [...new Set(rows.map((m) => m.name).filter(Boolean))].sort();
}

/** The requisitioning clinician: the signed-in doctor, or null if nobody is. */
export async function loadClinician(doctorId, fallbackName) {
  if (doctorId == null) return null;
  const rows = await rowsOrNone("doctors_registration");
  const row = rows.find((d) => String(d.doctor_id) === String(doctorId));
  return {
    name: row?.name || fallbackName || "",
    address: row?.address || "",
    licenseNumber: row?.license_number || "",
  };
}
