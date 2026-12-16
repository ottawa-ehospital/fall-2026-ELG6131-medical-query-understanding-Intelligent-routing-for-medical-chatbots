import { useState, useEffect } from "react";
import { loadDestinations } from "./destinations.js";
import { loadClinician, loadMedicineNames } from "./references.js";

// The database lists the order forms draw on.
export function useReferenceData(login) {
  const [destinations, setDestinations] = useState([]);
  const [medicineNames, setMedicineNames] = useState([]);
  const [clinician, setClinician] = useState(null);

  useEffect(() => {
    loadDestinations().then((found) => setDestinations(found || []));
    loadMedicineNames().then(setMedicineNames);
  }, []);

  const doctorId = login?.type === "Doctor" ? login.id : null;
  const loginName = login?.name;
  useEffect(() => {
    loadClinician(doctorId, loginName).then(setClinician);
  }, [doctorId, loginName]);

  return {
    destinations,
    medicineNames,
    clinician: clinician || { name: loginName },
    // Forms started before the clinician's record arrives would miss its details.
    loadingClinician: doctorId != null && !clinician,
  };
}
