// Form templates: declarative config per form type, reproducing the eHospital
// Prescription Form and Laboratory Requisition.
//
// `fields` maps field name -> definition:
//   type     "text" (default) | "textarea" | "date" | "time" | "select" |
//            "checkbox" (value "yes" or "") | "radio" | "choice" (tick at most
//            one) | "destination" (bound to the order's destination)
//   source   "chart" (pre-filled), "transcript" (auto-fill) or "manual" (default)
//   required flagged while empty
//   orderable counts towards `requiresOneOrderable`
// `layout` is a list of blocks arranging those fields on the page.
// Per form:
//   destinationKind / destinationLabel   where it is sent, and what to call that
//   patientNameFields   fields that name the patient, in reading order
//   summaryFields       tell one order from another; without it, the tests ordered
//   emptySummary        shown while those fields are empty
//   subjectField        what a single-subject order is about (see applyExtraction)
//   safetyFields        chart facts shown beside the form while it is written
// A field with `unitOf` is the unit of the field it names.

const text = (label, extra) => ({ label, type: "text", source: "manual", ...extra });
const chart = (label, extra) => text(label, { source: "chart", ...extra });
const heard = (label, extra) => text(label, { source: "transcript", ...extra });
const select = (label, options, extra) => heard(label, { type: "select", options, ...extra });
const check = (label, extra) => heard(label, { type: "checkbox", orderable: true, ...extra });

const options = (...values) => values.map((value) => ({ value, label: value }));

const prescription = {
  key: "prescription",
  label: "Prescription",
  title: "Prescription Form",
  destinationKind: "pharmacy",
  destinationLabel: "Pharmacy",
  // What the order is about: auto-fill never mixes in details of another one.
  subjectField: "medicine",
  // One order holds up to `maxForms` prescriptions, all sent to the same pharmacy.
  multiple: true,
  maxForms: 10,
  maxWidth: 720,
  sendLabel: "Send to Pharmacist",
  patientNameFields: ["patientName"],
  summaryFields: ["medicine", "dose"],
  emptySummary: "No medicine yet",
  safetyFields: ["allergies", "currentMedications"],
  fields: {
    patientName: chart("Patient name", { required: true }),
    patientId: chart("Patient ID", { required: true }),
    allergies: chart("Allergies"),
    currentMedications: chart("Current medications"),
    diagnosis: heard("Diagnosis", { required: true, placeholder: "Select a diagnosis", suggestionsFrom: "diagnoses" }),
    medicine: heard("Medicine", { required: true, placeholder: "Select a medicine", suggestionsFrom: "medicines" }),
    dose: heard("Dose"),
    doseUnit: select("Unit", options("mg", "g", "mcg", "mL", "IU", "units", "drops", "puffs"), { unitOf: "dose" }),
    route: select(
      "Route",
      options("Oral", "Sublingual", "Intravenous", "Intramuscular", "Subcutaneous", "Topical", "Transdermal", "Inhalation", "Nasal", "Ophthalmic", "Otic", "Rectal")
    ),
    frequency: heard("Frequency"),
    duration: heard("Duration"),
    // The default only applies while no duration has been heard without a unit.
    durationUnit: select("Unit", options("Days", "Weeks", "Months"), { default: "Days", unitOf: "duration" }),
    quantity: heard("Quantity"),
    quantityUnit: select("Unit", options("tablets", "capsules", "mL", "g", "patches", "vials", "inhalers", "bottles")),
    refill: heard("Refill"),
    pharmacy: { label: "Pharmacy", type: "destination", source: "manual" },
    description: heard("Description", { type: "textarea" }),
    creationTime: text("Creation Time", { readOnly: true, default: "now" }),
  },
  layout: [
    // Not on the eHospital form (it opens from the patient's page), but a
    // printed prescription must say who it is for.
    { row: ["patientName", "patientId"] },
    { heading: "Diagnosis Information" },
    { row: ["diagnosis", "medicine"] },
    { heading: "Medication Details" },
    { row: ["dose", "doseUnit", { name: "route", flex: 2 }] },
    { row: [{ name: "frequency", flex: 2 }, "duration", "durationUnit"] },
    { row: ["quantity", "quantityUnit", "refill", "pharmacy"] },
    { row: ["description"] },
    { divider: true },
    { row: ["creationTime"] },
  ],
};

const bloodTest = {
  key: "bloodTest",
  label: "Laboratory requisition",
  destinationKind: "lab",
  destinationLabel: "Lab",
  maxWidth: 1100,
  sendLabel: "Submit Lab Request and Print",
  printOnSend: true,
  patientNameFields: ["patientFirstName", "patientLastName"],
  requiresOneOrderable: "Select at least one test, or list one under Other Tests.",
  fields: {
    // Requisitioning clinician
    clinicianName: chart("Name"),
    clinicianAddress: chart("Address", { type: "textarea" }),
    clinicianNumber: text("Clinician/Practitioner Number"),
    cpsoNumber: chart("CPSO / Registration No."),
    payer: {
      label: "Check one",
      type: "radio",
      source: "manual",
      default: "ohip",
      options: [
        { value: "ohip", label: "OHIP/Insured" },
        { value: "thirdParty", label: "Third Party/Uninsured" },
        { value: "wsib", label: "WSIB" },
      ],
    },
    additionalClinicalInfo: heard("Additional Clinical Information", { type: "textarea" }),
    copyToPractitioner: check("Copy To Practitioner", { source: "manual", orderable: false }),
    copyToName: text("Name"),
    copyToAddress: text("Address", { type: "textarea" }),

    // For lab use only
    labNotes: text("Lab Notes", { type: "textarea", readOnly: true, placeholder: "..." }),
    serviceDate: text("Service Date", { readOnly: true, placeholder: "yyyy-mm-dd" }),

    // Patient
    urgentContactNumber: text("Clinician/Practitioner's Contact Number for Urgent Results"),
    healthNumber: chart("Health Number"),
    healthVersion: text("Version"),
    sex: {
      label: "Sex",
      type: "radio",
      source: "chart",
      options: [
        { value: "F", label: "F" },
        { value: "M", label: "M" },
      ],
    },
    dateOfBirth: chart("Date of Birth", { type: "date" }),
    province: chart("Province"),
    otherProvincialRegistration: text("Other Provincial Registration Number"),
    patientPhone: chart("Patient Contact Phone Number"),
    patientLastName: chart("Patient Last Name (as per OHIP card)", { required: true }),
    patientFirstName: chart("Patient First Name (as per OHIP card)", { required: true }),
    patientMiddleName: chart("Patient Middle Name (as per OHIP card)"),
    patientAddress: chart("Patient's Address (Including Postal Code)", { type: "textarea" }),

    // Biochemistry
    glucose: check("Glucose"),
    glucoseType: select("", options("Random", "Fasting"), { type: "radio" }),
    hba1c: check("HbA1C"),
    creatinine: check("Creatinine (eGFR)"),
    uricAcid: check("Uric Acid"),
    sodium: check("Sodium"),
    potassium: check("Potassium"),
    alt: check("ALT"),
    alkPhosphatase: check("Alk. Phosphatase"),
    bilirubin: check("Bilirubin"),
    albumin: check("Albumin"),
    lipidAssessment: check(
      'Lipid Assessment (includes Cholesterol, HDL-C, Triglycerides, Calculated LDL-C & Chol/HDL-C ratio; individual lipid tests must be ordered in the "Other Tests" section of this form)'
    ),
    albuminCreatinineRatio: check("Albumin/Creatinine Ratio, Urine"),
    urinalysis: check("Urinalysis"),
    neonatalBilirubin: check("Neonatal Bilirubin"),
    childAge: heard("Child's Age"),
    childAgeDays: heard("days"),
    childAgeHours: heard("hours"),
    neonatalClinicianPhone: text("Clinician/Practitioner tel. no."),
    neonatalPatientPhone: text("Patient's 24hr tel. no."),
    drugMonitoring: check("Therapeutic Drug Monitoring"),
    drug1Name: heard("Name of Drug #1"),
    drug2Name: heard("Name of Drug #2"),
    drug1TimeCollected: text("Time Collected #1 (hr.)"),
    drug2TimeCollected: text("#2 (hr.)"),
    drug1TimeLastDose: text("Time of Last Dose #1 (hr.)"),
    drug2TimeLastDose: text("#2 (hr.)"),
    drug1TimeNextDose: text("Time of Next Dose #1 (hr.)"),
    drug2TimeNextDose: text("#2 (hr.)"),
    signature: text("X Signature"),
    signatureDate: text("Date", { type: "date" }),

    // Hematology and immunology
    cbc: check("CBC"),
    inr: check("Prothrombin Time (INR)"),
    pregnancyTest: check("Pregnancy Test (Urine)"),
    monoScreen: check("Mononucleosis Screen"),
    rubella: check("Rubella"),
    prenatal: check("Prenatal: ABO, RhD, Antibody Screen (Titre and Ident. if positive)"),
    repeatPrenatal: check("Repeat Prenatal Antibodies"),

    // Microbiology
    cervical: check("Cervical"),
    vaginal: check("Vaginal"),
    groupBStrep: check("Vaginal Rectal Group B Strep"),
    chlamydia: check("Chlamydia (specify source)"),
    chlamydiaSource: heard("Chlamydia source", { placeholder: "source", hideLabel: true }),
    gc: check("GC (specify source)"),
    gcSource: heard("GC source", { placeholder: "source", hideLabel: true }),
    sputum: check("Sputum"),
    throat: check("Throat"),
    wound: check("Wound (specify source)"),
    woundSource: heard("Wound source", { placeholder: "source", hideLabel: true }),
    urine: check("Urine"),
    stoolCulture: check("Stool Culture"),
    stoolOvaParasites: check("Stool Ova & Parasites"),
    otherSwabs: check("Other Swabs / Pus (specify sources)"),
    otherSwabsSource: heard("Swab / pus source", { placeholder: "source", hideLabel: true }),
    specimenTime: text("Time", { type: "time" }),
    specimenDate: text("Date", { type: "date" }),

    // Viral hepatitis
    hepatitis: heard("Viral Hepatitis", {
      hideLabel: true,
      type: "choice",
      orderable: true,
      options: [
        { value: "acute", label: "Acute Hepatitis" },
        { value: "chronic", label: "Chronic Hepatitis" },
        { value: "immune", label: "Immune Status/Previous Exposure, specify:" },
      ],
    }),
    hepatitisA: check("Hepatitis A", { orderable: false }),
    hepatitisB: check("Hepatitis B", { orderable: false }),
    hepatitisC: check("Hepatitis C", { orderable: false }),

    // PSA and vitamin D
    totalPsa: check("Total PSA"),
    freePsa: check("Free PSA"),
    psaCoverage: heard("Specify one below:", {
      type: "choice",
      options: [
        { value: "insured", label: "Insured - Meets OHIP eligibility criteria" },
        { value: "uninsured", label: "Uninsured - Screening: Patient responsible for payment" },
      ],
    }),
    vitaminD: heard("Vitamin D (25-Hydroxy)", {
      hideLabel: true,
      type: "choice",
      orderable: true,
      options: [
        {
          value: "insured",
          label: "Insured - Meets OHIP eligibility criteria: osteopenia; osteoporosis; rickets; renal disease; malabsorption syndromes; medications affecting vitamin D metabolism",
        },
        { value: "uninsured", label: "Uninsured - Patient responsible for payment" },
      ],
    }),
    otherTests: heard("Other Tests - One Test Per Line", { type: "textarea", orderable: true, rows: 8, hideLabel: true }),
  },
  layout: [
    {
      columns: [
        {
          flex: 1,
          panel: true,
          blocks: [
            { title: "Laboratory Requisition", subtitle: "Requisitioning Clinician/Practitioner" },
            { row: ["clinicianName"] },
            { row: ["clinicianAddress"] },
            { row: ["clinicianNumber", "cpsoNumber"] },
            { row: ["payer"] },
            { row: ["additionalClinicalInfo"] },
            { row: ["copyToPractitioner"] },
            { row: ["copyToName"] },
            { row: ["copyToAddress"] },
          ],
        },
        {
          flex: 2,
          panel: true,
          blocks: [
            { panel: "For lab use only", blocks: [{ row: ["labNotes"] }, { row: ["serviceDate"] }] },
            { row: ["urgentContactNumber"] },
            { row: [{ name: "healthNumber", flex: 2 }, "healthVersion", { name: "sex", flex: 0 }, { name: "dateOfBirth", flex: 2 }] },
            { row: ["province", { name: "otherProvincialRegistration", flex: 2 }, "patientPhone"] },
            { row: ["patientLastName"] },
            { row: ["patientFirstName", "patientMiddleName"] },
            { row: ["patientAddress"] },
            {
              note: 'Note: separate Requisitions are required for cytology, histology/pathology, ColonCancerCheck FIT Test, and tests performed by Public Health Laboratory',
            },
          ],
        },
      ],
    },
    {
      columns: [
        {
          blocks: [
            { band: "Biochemistry" },
            { row: ["glucose", "glucoseType"] },
            ...["hba1c", "creatinine", "uricAcid", "sodium", "potassium", "alt", "alkPhosphatase", "bilirubin", "albumin", "lipidAssessment", "albuminCreatinineRatio", "urinalysis"].map((name) => ({ row: [name] })),
            { divider: true },
            { row: ["neonatalBilirubin"] },
            { row: ["childAge", "childAgeDays", "childAgeHours"] },
            { row: ["neonatalClinicianPhone"] },
            { row: ["neonatalPatientPhone"] },
            { divider: true },
            { row: ["drugMonitoring"] },
            { row: ["drug1Name"] },
            { row: ["drug2Name"] },
            { row: ["drug1TimeCollected", "drug2TimeCollected"] },
            { row: ["drug1TimeLastDose", "drug2TimeLastDose"] },
            { row: ["drug1TimeNextDose", "drug2TimeNextDose"] },
            { note: "I hereby certify the tests ordered are not for registered in or out patients of a hospital" },
            { row: ["signature", "signatureDate"] },
          ],
        },
        {
          blocks: [
            { band: "Hematology" },
            { row: ["cbc"] },
            { row: ["inr"] },
            { band: "Immunology" },
            ...["pregnancyTest", "monoScreen", "rubella", "prenatal", "repeatPrenatal"].map((name) => ({ row: [name] })),
            { band: "Microbiology ID & Sensitivities (If Warranted)" },
            { row: ["cervical"] },
            { row: ["vaginal"] },
            { row: ["groupBStrep"] },
            { row: ["chlamydia", "chlamydiaSource"] },
            { row: ["gc", "gcSource"] },
            { row: ["sputum"] },
            { row: ["throat"] },
            { row: ["wound", "woundSource"] },
            { row: ["urine"] },
            { row: ["stoolCulture"] },
            { row: ["stoolOvaParasites"] },
            { row: ["otherSwabs", "otherSwabsSource"] },
            { band: "Specimen Collection" },
            { row: ["specimenTime", "specimenDate"] },
          ],
        },
        {
          blocks: [
            { band: "Viral Hepatitis (Check one only)" },
            { row: ["hepatitis"] },
            { row: ["hepatitisA", "hepatitisB", "hepatitisC"] },
            { note: 'Or order other individual Hepatitis tests in the "Other Tests" section below' },
            { band: "Prostate Specific Antigen (PSA)" },
            { row: ["totalPsa"] },
            { row: ["freePsa"] },
            { row: ["psaCoverage"] },
            { band: "Vitamin D (25-Hydroxy)" },
            { row: ["vitaminD"] },
            { band: "Other Tests - One Test Per Line" },
            { row: ["otherTests"] },
          ],
        },
      ],
    },
  ],
};

export const TEMPLATES = { prescription, bloodTest };
