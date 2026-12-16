import { TEMPLATES } from "./templates.js";
import { fetchTableRows } from "./courseTables.js";

let cachedDestinations = null;

// The course API stores coordinates after "||" as JSON: "street, city, ON||{\"lat\":..,\"lng\":..}".
function parseAddress(raw = "") {
  const [address, coordinates] = raw.split("||");
  let location = null;
  if (coordinates) {
    try {
      location = JSON.parse(coordinates);
    } catch {
      location = null;
    }
  }
  return { address: address.trim(), location };
}

export async function loadDestinations() {
  if (cachedDestinations) return cachedDestinations;

  try {
    const [pharmacies, labs] = await Promise.all([
      fetchTableRows("pharmacy_registration"),
      fetchTableRows("lab_registration"),
    ]);

    cachedDestinations = [
      ...pharmacies.map((p) => ({
        id: p.pharmacy_id,
        kind: "pharmacy",
        name: p.name,
        email: p.email,
        phone: p.phone_number,
        ...parseAddress(p.address),
      })),
      ...labs.map((l) => ({
        id: l.lab_id,
        kind: "lab",
        name: l.name,
        email: l.email,
        phone: l.phone_number,
        ...parseAddress(l.address),
      })),
    ];

    return cachedDestinations;
  } catch (error) {
    console.error("Failed to load destinations:", error);
    return [];
  }
}

export function destinationsFor(destinations, formType) {
  if (!destinations?.length) return [];
  const kind = TEMPLATES[formType]?.destinationKind;
  return destinations.filter((d) => d.kind === kind);
}
