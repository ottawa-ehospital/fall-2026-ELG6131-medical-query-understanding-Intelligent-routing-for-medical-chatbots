// Reads a table of the course database through the backend proxy.
import { BASE_URL } from "../constants.js";

/** @returns the table's rows; throws if they cannot be loaded. */
export async function fetchTableRows(table) {
  const response = await fetch(`${BASE_URL}/api/table/${table}`);
  const body = await response.json();
  if (!Array.isArray(body.data)) throw new Error(body.error || `No rows returned for ${table}`);
  return body.data;
}
