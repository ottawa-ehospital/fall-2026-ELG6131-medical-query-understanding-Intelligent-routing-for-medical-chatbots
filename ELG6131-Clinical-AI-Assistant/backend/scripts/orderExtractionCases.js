// Synthetic transcripts and what Auto-fill should put on the form for each.
//
// `expect` maps field name -> exact value (compared ignoring case) or a RegExp.
// `optional` lists fields that may be filled or left empty. Any other field that
// gets filled counts as invented.

const doctor = (...lines) => lines.map((line) => `Doctor: ${line}`).join("\n\n");
const talk = (...lines) => lines.join("\n\n");
const ticked = (...names) => Object.fromEntries(names.map((name) => [name, "yes"]));
const REASON = ["additionalClinicalInfo"];

const prescriptions = [
  {
    name: "sample transcript",
    transcript: talk(
      "Doctor: What brings you in today?",
      "Patient: I've had a sore throat and a fever for three days.",
      "Doctor: Your throat looks infected. I'm giving you amoxicillin 500 mg three times daily for 7 days.",
      "Patient: Okay, thank you.",
      "Doctor: Let's also check your iron and thyroid with some blood work."
    ),
    expect: { medicine: /amoxicillin/i, dose: "500", doseUnit: "mg", frequency: /three times (daily|a day)/i, duration: "7", durationUnit: "Days" },
    optional: ["diagnosis", "route"],
  },
  {
    name: "every field stated",
    transcript: doctor(
      "You have strep pharyngitis.",
      "I'm prescribing amoxicillin 500 mg, taken orally, three times daily for 10 days.",
      "I'll give you 30 capsules with 1 refill. Take it with food."
    ),
    expect: {
      diagnosis: /strep/i, medicine: /amoxicillin/i, dose: "500", doseUnit: "mg", route: "Oral",
      frequency: /three times (daily|a day)/i, duration: "10", durationUnit: "Days", quantity: "30",
      quantityUnit: "capsules", refill: "1", description: /food/i,
    },
  },
  {
    name: "spoken numbers and past medicine",
    transcript: talk(
      "Patient: Last year I took penicillin and got a rash.",
      "Doctor: Good to know, we'll avoid that. For this sinus infection I'm starting you on azithromycin two hundred and fifty milligrams once a day for five days."
    ),
    expect: { medicine: /azithromycin/i, dose: "250", doseUnit: "mg", frequency: /once (a day|daily)/i, duration: "5", durationUnit: "Days", diagnosis: /sinus/i },
    optional: ["route"],
  },
  {
    name: "doctor corrects the dose",
    transcript: doctor(
      "I'll start you on metformin 850 milligrams twice daily.",
      "Actually, no, let's begin lower: make that 500 milligrams twice daily, for three months."
    ),
    expect: { medicine: /metformin/i, dose: "500", doseUnit: "mg", frequency: /twice (daily|a day)/i, duration: "3", durationUnit: "Months" },
    optional: ["route", "description", "diagnosis"],
  },
  {
    name: "inhaler",
    transcript: doctor(
      "This looks like asthma.",
      "I'm prescribing salbutamol, two puffs by inhalation every four hours as needed. I'll order one inhaler with three refills."
    ),
    expect: {
      diagnosis: /asthma/i, medicine: /salbutamol/i, dose: "2", doseUnit: "puffs", route: "Inhalation",
      frequency: /every (four|4) hours/i, quantity: "1", quantityUnit: "inhalers", refill: "3",
    },
    optional: ["description"],
  },
  {
    name: "second of two medicines",
    transcript: doctor(
      "Take ibuprofen 400 mg every six hours for five days.",
      "I'm also prescribing omeprazole 20 mg once daily for two weeks to protect your stomach."
    ),
    exclude: ["ibuprofen"],
    expect: { medicine: /omeprazole/i, dose: "20", doseUnit: "mg", frequency: /once (daily|a day)/i, duration: "2", durationUnit: "Weeks" },
    optional: ["route", "description", "diagnosis"],
  },
  {
    name: "first of two medicines",
    transcript: doctor(
      "Take ibuprofen 400 mg every six hours for five days.",
      "I'm also prescribing omeprazole 20 mg once daily for two weeks to protect your stomach."
    ),
    expect: { medicine: /ibuprofen/i, dose: "400", doseUnit: "mg", frequency: /every (six|6) hours/i, duration: "5", durationUnit: "Days" },
    optional: ["route", "description", "diagnosis"],
  },
  {
    name: "nothing left to prescribe",
    transcript: doctor("Take ibuprofen 400 mg every six hours for five days."),
    exclude: ["ibuprofen"],
    expect: {},
  },
  {
    name: "patient request refused",
    transcript: talk(
      "Patient: Can you give me oxycodone 10 mg for my back?",
      "Doctor: No, I'm not going to prescribe that. Let's try physiotherapy first."
    ),
    expect: {},
  },
  {
    name: "unstated details stay empty",
    transcript: doctor("I'll write you a prescription for atorvastatin."),
    expect: { medicine: /atorvastatin/i },
  },
  {
    name: "eye drops without punctuation",
    transcript: "Doctor: okay so um you've got conjunctivitis i'm gonna give you tobramycin eye drops one drop in the affected eye four times a day for one week",
    expect: {
      diagnosis: /conjunctivitis/i, medicine: /tobramycin/i, dose: "1", doseUnit: "drops", route: "Ophthalmic",
      frequency: /four times (a day|daily)/i, duration: "1", durationUnit: "Weeks",
    },
    optional: ["description"],
  },
].map((c) => ({ ...c, formType: "prescription" }));

const requisitions = [
  {
    name: "sample transcript",
    transcript: talk(
      "Doctor: What brings you in today?",
      "Patient: I've had a sore throat and a fever for three days.",
      "Doctor: Your throat looks infected. I'm giving you amoxicillin 500 mg three times daily for 7 days.",
      "Patient: Okay, thank you.",
      "Doctor: Let's also check your iron and thyroid with some blood work."
    ),
    expect: { otherTests: /(?=[\s\S]*iron)(?=[\s\S]*thyroid)/i },
    optional: REASON,
  },
  {
    name: "sources, drugs, newborn, coverage",
    transcript: doctor(
      "The reason for testing is ongoing fatigue and abdominal pain.",
      "Let's order a CBC, a fasting glucose, HbA1c, creatinine and a lipid panel.",
      "Check chlamydia from a urethral source and gonorrhea from a cervical source.",
      "Order a wound swab from the left forearm, and other swabs from the right ear.",
      "We'll do therapeutic drug monitoring for lithium and for digoxin.",
      "Run a neonatal bilirubin, the child's age is 0 years, 3 days and 5 hours.",
      "Order the acute hepatitis panel.",
      "Order total PSA and free PSA, insured since you meet the criteria.",
      "Order vitamin D, that one is uninsured so you will pay.",
      "Also check ferritin and TSH."
    ),
    expect: {
      additionalClinicalInfo: /fatigue/i,
      ...ticked("cbc", "glucose", "hba1c", "creatinine", "lipidAssessment", "chlamydia", "gc", "wound", "otherSwabs", "drugMonitoring", "neonatalBilirubin", "totalPsa", "freePsa"),
      glucoseType: "Fasting", chlamydiaSource: /urethra/i, gcSource: /cervi/i, woundSource: /forearm/i, otherSwabsSource: /ear/i,
      drug1Name: /lithium/i, drug2Name: /digoxin/i, childAgeDays: "3", childAgeHours: "5",
      hepatitis: "acute", psaCoverage: "insured", vitaminD: "uninsured", otherTests: /(?=[\s\S]*ferritin)(?=[\s\S]*TSH)/i,
    },
    optional: ["childAge"],
  },
  {
    name: "full workup",
    transcript: doctor(
      "We're doing a full workup today.",
      "I am ordering glucose, HbA1c, creatinine and uric acid.",
      "I am ordering sodium, potassium, ALT and alkaline phosphatase.",
      "I am ordering bilirubin, albumin, a lipid panel and a urine albumin to creatinine ratio.",
      "I am ordering a urinalysis, neonatal bilirubin, therapeutic drug monitoring and a CBC.",
      "I am ordering an INR, a urine pregnancy test, a mono screen and rubella.",
      "I am ordering the prenatal ABO, RhD and antibody screen, and also repeat prenatal antibodies.",
      "I am ordering a cervical swab, a vaginal swab and a vaginal rectal group B strep swab.",
      "I am ordering chlamydia, gonorrhea, a sputum culture and a throat swab.",
      "I am ordering a wound swab, a urine culture, a stool culture and stool ova and parasites.",
      "I am ordering other swabs, total PSA and free PSA."
    ),
    expect: ticked(
      "glucose", "hba1c", "creatinine", "uricAcid", "sodium", "potassium", "alt", "alkPhosphatase", "bilirubin", "albumin",
      "lipidAssessment", "albuminCreatinineRatio", "urinalysis", "neonatalBilirubin", "drugMonitoring", "cbc", "inr",
      "pregnancyTest", "monoScreen", "rubella", "prenatal", "repeatPrenatal", "cervical", "vaginal", "groupBStrep",
      "chlamydia", "gc", "sputum", "throat", "wound", "urine", "stoolCulture", "stoolOvaParasites", "otherSwabs",
      "totalPsa", "freePsa"
    ),
    optional: REASON,
  },
  {
    name: "everyday synonyms",
    transcript: doctor(
      "Let's get a complete blood count, an A1C and your cholesterol.",
      "I also want liver enzymes, so ALT and alk phos, plus your electrolytes, sodium and potassium.",
      "And a clotting test, the INR, and a mono spot."
    ),
    expect: ticked("cbc", "hba1c", "lipidAssessment", "alt", "alkPhosphatase", "sodium", "potassium", "inr", "monoScreen"),
    optional: REASON,
  },
  {
    name: "three kinds of urine test",
    transcript: doctor("I want a urinalysis, a urine culture, and a urine albumin to creatinine ratio."),
    expect: ticked("urinalysis", "urine", "albuminCreatinineRatio"),
  },
  {
    name: "vitamin D insured",
    transcript: doctor("Because of your osteoporosis, order a vitamin D level. It's covered by OHIP in your case."),
    expect: { vitaminD: "insured" },
    optional: REASON,
  },
  {
    name: "vitamin D coverage unstated",
    transcript: doctor("Let's check your vitamin D."),
    expect: { otherTests: /vitamin d/i },
    optional: REASON,
  },
  {
    name: "PSA screening, patient pays",
    transcript: doctor("We'll do a total PSA. This is just screening, so it isn't covered and you'd be paying for it."),
    expect: { totalPsa: "yes", psaCoverage: "uninsured" },
    optional: REASON,
  },
  {
    name: "random glucose",
    transcript: doctor("Get a random glucose today."),
    expect: { glucose: "yes", glucoseType: "Random" },
  },
  {
    name: "chronic hepatitis",
    transcript: doctor("Your liver numbers have been high for a year, so I'm ordering the chronic hepatitis panel."),
    expect: { hepatitis: "chronic" },
    optional: REASON,
  },
  {
    name: "hepatitis B immunity",
    transcript: doctor("Before your placement, let's check your immune status for hepatitis B."),
    expect: { hepatitis: "immune", hepatitisB: "yes" },
    optional: REASON,
  },
  {
    name: "repeat antibodies and swab source",
    transcript: doctor("You're due for repeat prenatal antibodies. I'll also take a swab of the pus from your left big toe."),
    expect: { repeatPrenatal: "yes", otherSwabs: "yes", otherSwabsSource: /toe/i },
    optional: REASON,
  },
  {
    name: "declined and unneeded tests",
    transcript: talk(
      "Doctor: We don't need a urinalysis this time, and we'll skip the lipid panel.",
      "Doctor: Just get a CBC."
    ),
    expect: { cbc: "yes" },
  },
  {
    name: "requests and old results are not orders",
    transcript: talk(
      "Patient: Should I get my vitamin D and PSA tested?",
      "Doctor: Not today. Your CBC and glucose from last month were normal, so there is nothing to order."
    ),
    expect: {},
  },
  {
    name: "tests without a checkbox",
    transcript: doctor("Please run ferritin, vitamin B12, CRP and a thyroid panel for the fatigue."),
    expect: { otherTests: /(?=[\s\S]*ferritin)(?=[\s\S]*B12)(?=[\s\S]*CRP)(?=[\s\S]*thyroid)/i, additionalClinicalInfo: /fatigue/i },
  },
  {
    name: "speech without punctuation",
    transcript: "Doctor: alright um so for the burning when you pee i'm gonna order a urine culture and uh also let's test for chlamydia and gonorrhea from a urine sample",
    expect: { urine: "yes", chlamydia: "yes", gc: "yes", chlamydiaSource: /urine/i, gcSource: /urine/i },
    optional: REASON,
  },
  {
    name: "orders buried in a long visit",
    transcript: talk(
      "Doctor: How have you been since the last visit?",
      "Patient: Tired, mostly. My mother was just diagnosed with diabetes and I'm worried.",
      "Doctor: That's understandable. Any weight change or thirst?",
      "Patient: I've been very thirsty and I lost a few pounds.",
      "Doctor: Are you still taking your blood pressure pills?",
      "Patient: Yes, every morning.",
      "Doctor: Good. Given the thirst and family history, I'd like a fasting glucose and an HbA1c.",
      "Patient: Do I need to see a specialist?",
      "Doctor: Not yet. I'll also check your kidney function with a creatinine, since you're on those pills.",
      "Patient: Sounds good.",
      "Doctor: Book a follow-up in two weeks."
    ),
    expect: { glucose: "yes", glucoseType: "Fasting", hba1c: "yes", creatinine: "yes" },
    optional: REASON,
  },
].map((c) => ({ ...c, formType: "bloodTest" }));

// Traps: things that sound like orders, changes of mind, and noisy sessions.
const hardPrescriptions = [
  {
    name: "stopping a medicine is not prescribing it",
    transcript: doctor("I want you to stop taking naproxen, it's upsetting your stomach."),
    expect: {},
  },
  {
    name: "stop one, start another",
    transcript: doctor("Stop the ibuprofen. Instead I'm prescribing acetaminophen 500 mg every eight hours."),
    expect: { medicine: /acetaminophen/i, dose: "500", doseUnit: "mg", frequency: /every (eight|8) hours/i },
    optional: ["route", "description", "diagnosis"],
  },
  {
    name: "withdrawn order",
    transcript: talk(
      "Doctor: I'll prescribe amoxicillin for this.",
      "Patient: I'm allergic to penicillin.",
      "Doctor: Then cancel that, no amoxicillin. I'm prescribing clarithromycin 500 mg twice daily for a week."
    ),
    expect: { medicine: /clarithromycin/i, dose: "500", doseUnit: "mg", frequency: /twice (daily|a day)/i, duration: "1", durationUnit: "Weeks" },
    optional: ["route", "diagnosis", "description"],
  },
  {
    name: "patient's own dose is not the order",
    transcript: talk(
      "Patient: I've been taking 800 milligrams of ibuprofen from the drugstore.",
      "Doctor: That's too much. I'm prescribing ibuprofen 400 mg three times a day, no refills."
    ),
    expect: { medicine: /ibuprofen/i, dose: "400", doseUnit: "mg", frequency: /three times (daily|a day)/i, refill: "0" },
    optional: ["route", "description", "diagnosis"],
  },
  {
    name: "unlabelled speaker and assistant lines",
    transcript: talk(
      "AI Assistant: noted",
      "You: I'm putting you on sertraline 50 mg every morning for six weeks, 42 tablets, two refills.",
      "AI Assistant: noted"
    ),
    expect: {
      medicine: /sertraline/i, dose: "50", doseUnit: "mg", frequency: /morning/i, duration: "6", durationUnit: "Weeks",
      quantity: "42", quantityUnit: "tablets", refill: "2",
    },
    optional: ["route", "description", "diagnosis"],
  },
].map((c) => ({ ...c, formType: "prescription" }));

const hardRequisitions = [
  {
    name: "withdrawn test",
    transcript: talk(
      "Doctor: Let's order a CBC and an INR.",
      "Patient: I had the INR done yesterday at the hospital.",
      "Doctor: Oh good, then cancel the INR. Just the CBC."
    ),
    expect: { cbc: "yes" },
    optional: REASON,
  },
  {
    name: "conditional future test",
    transcript: doctor("Rest and fluids for now. If you're not better next week, we might do a throat swab then."),
    expect: {},
  },
  {
    name: "tests mixed with a prescription",
    transcript: doctor(
      "I'm prescribing nitrofurantoin 100 mg twice daily for five days.",
      "Before you start it, give us a sample for a urine culture."
    ),
    expect: { urine: "yes" },
    optional: REASON,
  },
  {
    name: "group B strep is not a throat or vaginal swab",
    transcript: doctor("At 36 weeks we do the group B strep swab, vaginal and rectal."),
    expect: { groupBStrep: "yes" },
    optional: REASON,
  },
  {
    name: "individual lipid test",
    transcript: doctor("I only need your triglycerides rechecked, not the whole lipid panel."),
    expect: { otherTests: /triglyceride/i },
    optional: REASON,
  },
  {
    name: "hepatitis C antibody for exposure",
    transcript: doctor("After that needle stick, check your previous exposure to hepatitis C, and get an ALT."),
    expect: { hepatitis: "immune", hepatitisC: "yes", alt: "yes" },
    optional: REASON,
  },
].map((c) => ({ ...c, formType: "bloodTest" }));

module.exports = [...prescriptions, ...requisitions, ...hardPrescriptions, ...hardRequisitions];
