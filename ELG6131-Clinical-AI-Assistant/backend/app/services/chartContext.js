const mysql = require("../models/dbConnection");
const courseApi = require("./courseApiClient");

function formatDate(value) {
  if (!value) return null;
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return String(value);
  return d.toISOString().slice(0, 10);
}

function ageFromDob(dob) {
  if (!dob) return null;
  const d = new Date(dob);
  if (Number.isNaN(d.getTime())) return null;
  const today = new Date();
  let age = today.getFullYear() - d.getFullYear();
  const m = today.getMonth() - d.getMonth();
  if (m < 0 || (m === 0 && today.getDate() < d.getDate())) age--;
  return age;
}

function buildDisplayName(patient) {
  if (patient.name) return String(patient.name).trim();
  return [patient.FName, patient.MName, patient.LName].filter(Boolean).join(" ").trim();
}

/** Strip spoken patient scripts / training meta from stored triage text for display + prompts. */
function looksLikeSpokenPatientScript(text) {
  const s = String(text || "").trim();
  if (!s) return false;
  // Do NOT treat long clinical summaries as spoken scripts — only clear patient-facing speech patterns.
  return /recommendation given to patient|goodbye for now|i'm (glad|starting|recommending)|pharmacy on file|hang tight|take care[,.]/i.test(
    s
  );
}

function cleanPriorPlan(raw) {
  let text = String(raw || "").trim();
  if (!text) return null;

  // Drop the spoken script block entirely (old messy saves).
  text = text.replace(
    /recommendation given to patient:[\s\S]*$/i,
    ""
  );

  const keep = [];
  for (const line of text.split(/\n+/)) {
    const t = line.trim();
    if (!t) continue;
    if (/^clinician agreed with ai/i.test(t)) continue;
    if (/^clinician partially agreed/i.test(t)) continue;
    if (/^clinician disagreed/i.test(t)) continue;
    if (/^recommendation given to patient/i.test(t)) continue;
    if (/^final disposition:\s*/i.test(t)) {
      keep.push(t.replace(/^final disposition:\s*/i, "").trim());
      continue;
    }
    if (/^medication plan:\s*$/i.test(t)) continue;
    if (/^tests ordered:\s*$/i.test(t)) continue;
    if (/^clinician notes:\s*$/i.test(t)) continue;
    keep.push(t);
  }

  const cleaned = keep.join("\n").trim();
  return cleaned || null;
}

function cleanPriorSummary(raw, cleanedPlan) {
  const s = String(raw || "").trim();
  if (!s) return cleanedPlan || null;
  if (looksLikeSpokenPatientScript(s)) {
    // Prefer structured plan over the spoken paragraph.
    return cleanedPlan || "Follow-up visit completed.";
  }
  // Keep enough of the visit narrative for the chart panel (Visit 1 intake can be long).
  if (s.length > 1200) return s.slice(0, 1200).trim() + "…";
  return s;
}

function formatPriorTriageRow(r) {
  const cleanedPlan = cleanPriorPlan(r.recommended_action);
  const rawSymptoms = String(r.symptoms || "").trim();
  const genericReason =
    /^(follow[-\s]?up|visit log|clinical intake|follow-up visit|follow-up test|initial visit)\b/i.test(
      rawSymptoms
    ) ||
    /review prior test/i.test(rawSymptoms) ||
    /chief complaint and intake/i.test(rawSymptoms);

  return {
    date: formatDate(r.completed_at || r.check_in_time),
    symptoms: genericReason ? null : rawSymptoms || null,
    visitReason: genericReason ? rawSymptoms : null,
    clinicalSummary: cleanPriorSummary(r.clinical_summary, cleanedPlan),
    recommendedAction: cleanedPlan,
    urgencyLevel: r.ctas_urgency_level,
    riskScore: r.risk_score,
    status: r.status,
    queue: r.queue_name,
  };
}

function normalizeTestResults({ labTests = [], bloodTests = [], eyeTests = [] }) {
  const results = [];

  labTests.forEach((lab) => {
    results.push({
      category: "Lab / imaging",
      testName: lab.test_type,
      result: lab.result,
      date: formatDate(lab.test_date),
      status: lab.status,
      comments: lab.comments,
    });
  });

  bloodTests.forEach((bt) => {
    results.push({
      category: "Blood test",
      testName: bt.test_name,
      result: [bt.result_value, bt.unit].filter(Boolean).join(" "),
      date: formatDate(bt.test_date),
      status: null,
      details: bt.normal_range ? `Normal range: ${bt.normal_range}` : null,
    });
  });

  eyeTests.forEach((et) => {
    const details = [et.vision_metric, et.vision_score != null ? `score ${et.vision_score}` : null]
      .filter(Boolean)
      .join(" | ");
    results.push({
      category: "Eye exam",
      testName: et.test_type,
      result: et.result,
      date: formatDate(et.test_date),
      status: null,
      details: details || null,
      comments: et.comments,
    });
  });

  return results.sort((a, b) => String(b.date || "").localeCompare(String(a.date || "")));
}

function normalizeChart(
  patientId,
  patient,
  allergies,
  history,
  visits,
  prescriptions,
  testResults = [],
  extended = {}
) {
  const {
    priorTriage = [],
    testOrders = [],
    diagnoses = [],
    vitals = [],
    ecgResults = [],
    familyHistory = [],
    surgicalHistory = [],
    wearableVitals = [],
    wearableWorkouts = [],
  } = extended;

  return {
    patientId,
    displayName: buildDisplayName(patient),
    // Only some databases store the name in parts; others give one string.
    nameParts: patient.LName
      ? { first: patient.FName || "", middle: patient.MName || "", last: patient.LName }
      : null,
    dataSource: courseApi.useCourseApi() ? "course_api" : "mysql",
    demographics: {
      age: patient.Age ?? ageFromDob(patient.dob),
      gender: patient.Gender || patient.gender,
      dateOfBirth: formatDate(patient.date_of_birth || patient.dob),
      bloodGroup: patient.BloodGroup || null,
      weightKg: patient.weight_kg ?? null,
      heightCm: patient.height_cm ?? null,
      // Used to pre-fill order forms; not included in LLM prompts.
      healthNumber: patient.OHIP_code || null,
      phone: patient.phone_number || null,
      // The course API appends map coordinates after "||".
      address: String(patient.contact_info || "").split("||")[0].trim() || null,
    },
    allergies: allergies.map((a) => ({
      name: a.name || a.allergen,
      severity: a.severity,
      status: a.status,
    })),
    medicalHistory: history.map((h) => ({
      description: h.description || h.condition,
      treatment: h.treatment || h.treatment_given,
      status: h.status,
      notes: h.notes,
    })),
    recentVisits: visits.map((v) => ({
      date: formatDate(v.date || v.datetime),
      reason: v.reason_for_visit || v.status || "appointment",
      observations: v.observations || v.notes || null,
    })),
    prescriptions: prescriptions.map((rx) => ({
      description: rx.description || rx.medicine_name || rx.prescription_description,
      dose: rx.dose || rx.dosage || [rx.dose, rx.dose_unit].filter(Boolean).join(" "),
      frequency: rx.frequency,
      route: rx.route,
      status: rx.status,
    })),
    priorTriage: priorTriage.map((r) => formatPriorTriageRow(r)),
    testOrders: testOrders.map((o) => ({
      date: formatDate(o.date_requested),
      testType: o.test_type,
      department: o.department,
      priority: o.priority,
      status: o.status,
      resultDate: formatDate(o.result_date),
      clinicalInfo: o.clinical_info,
      notes: o.notes,
    })),
    diagnoses: diagnoses.map((d) => ({
      code: d.diagnosis_code,
      description: d.diagnosis_description,
      date: formatDate(d.diagnosis_date),
    })),
    vitals: vitals.map((v) => ({
      date: formatDate(v.recorded_on),
      bloodPressure: v.blood_pressure,
      heartRate: v.heart_rate,
      temperature: v.temperature,
      respiratoryRate: v.respiratory_rate,
      notes: v.notes,
    })),
    wearableVitals: wearableVitals.map((v) => ({
      date: formatDate(v.timestamp || v.recorded_on),
      timestamp: v.timestamp || v.recorded_on,
      heartRate: v.heart_rate != null ? Number(v.heart_rate) : null,
      steps: v.steps != null ? Number(v.steps) : null,
      calories: v.calories != null ? Number(v.calories) : null,
      sleepHours: v.sleep != null ? parseFloat(v.sleep) : null,
      restingHeartRate: v.resting_heart_rate != null ? Number(v.resting_heart_rate) : null,
      hrvSdnn: v.hrv_sdnn != null ? Number(v.hrv_sdnn) : null,
      respiratoryRate: v.respiratory_rate != null ? Number(v.respiratory_rate) : null,
      stressScore: v.stress_score != null ? Number(v.stress_score) : null,
    })),
    wearableWorkouts: wearableWorkouts.map((w) => ({
      date: formatDate(w.start_time),
      type: w.workout_type,
      startTime: w.start_time,
      endTime: w.end_time,
      durationMinutes:
        w.duration_seconds != null ? Math.round(Number(w.duration_seconds) / 60) : null,
      distanceKm:
        w.distance_meters != null
          ? Math.round((parseFloat(w.distance_meters) / 1000) * 10) / 10
          : null,
      calories: w.active_energy_kcal != null ? parseFloat(w.active_energy_kcal) : null,
      avgHeartRate: w.average_heart_rate_bpm != null ? Number(w.average_heart_rate_bpm) : null,
      maxHeartRate: w.max_heart_rate_bpm != null ? Number(w.max_heart_rate_bpm) : null,
      device: w.source_device_name || null,
    })),
    ecgResults: ecgResults.map((e) => ({
      date: formatDate(e.recorded_on),
      result: e.ecg_result,
      comments: e.comments,
    })),
    familyHistory: familyHistory.map((f) => ({
      relation: f.relation,
      condition: f.condition,
      notes: f.notes,
    })),
    surgicalHistory: surgicalHistory.map((s) => ({
      type: s.surgery_type,
      date: formatDate(s.surgery_date),
      surgeon: s.surgeon_name,
      hospital: s.hospital_name,
      recoveryStatus: s.recovery_status,
      notes: s.notes,
    })),
    labResults: testResults.map((t) => ({
      category: t.category,
      date: t.date,
      testType: t.testName,
      result: t.result,
      status: t.status,
      details: t.details,
      comments: t.comments,
    })),
    testResults,
  };
}

async function fetchChartContextFromMysql(patientId) {
  const id = patientId;
  const patients = await mysql.query(
    `SELECT id, FName, MName, LName, Age, Gender, date_of_birth, BloodGroup
     FROM patients_registration WHERE id = ? LIMIT 1`,
    [id]
  );
  if (!patients.length) return null;

  const patient = patients[0];
  const [allergies, history, visits, prescriptions] = await Promise.all([
    mysql.query(
      `SELECT name, severity, status FROM allergy_records WHERE patient_id = ? ORDER BY id DESC LIMIT 8`,
      [id]
    ),
    mysql.query(
      `SELECT description, treatment, status FROM medical_history WHERE patient_id = ? ORDER BY start_date DESC LIMIT 8`,
      [id]
    ),
    mysql.query(
      `SELECT date, reason_for_visit, observations
       FROM doctor_patient_visits WHERE patient_id = ? ORDER BY date DESC LIMIT 3`,
      [id]
    ),
    mysql.query(
      `SELECT prescription_description, dose, dose_unit, frequency, route
       FROM prescription WHERE patient_id = ? ORDER BY prescription_creation_time DESC LIMIT 5`,
      [id]
    ),
  ]);

  return normalizeChart(id, patient, allergies, history, visits, prescriptions);
}

async function fetchChartContextFromCourseApi(patientId) {
  const id = patientId;
  const patient = await courseApi.getTableRow("patients_registration", id);
  if (!patient) return null;

  const [
    allergies,
    history,
    appointments,
    prescriptions,
    labTests,
    bloodTests,
    eyeTests,
    priorTriage,
    testOrders,
    diagnoses,
    vitals,
    ecgResults,
    familyHistory,
    surgicalHistory,
    wearableVitals,
    wearableWorkouts,
  ] = await Promise.all([
    courseApi.sqlSelect(
      `SELECT allergen, severity, recorded_on FROM allergy_records WHERE patient_id = :pid ORDER BY record_id DESC LIMIT 8`,
      { pid: id }
    ),
    courseApi.sqlSelect(
      `SELECT \`condition\`, treatment_given, status, notes, diagnosis_date
       FROM medical_history WHERE patient_id = :pid ORDER BY diagnosis_date DESC LIMIT 8`,
      { pid: id }
    ),
    courseApi.sqlSelect(
      `SELECT datetime, status FROM appointments WHERE patient_id = :pid ORDER BY datetime DESC LIMIT 3`,
      { pid: id }
    ),
    courseApi.sqlSelect(
      `SELECT medicine_name, dosage, status, issued_on, notes
       FROM prescription WHERE patient_id = :pid ORDER BY issued_on DESC LIMIT 5`,
      { pid: id }
    ),
    courseApi.sqlSelect(
      `SELECT test_type, result, status, test_date, comments
       FROM lab_tests WHERE patient_id = :pid ORDER BY test_date DESC LIMIT 10`,
      { pid: id }
    ),
    courseApi.sqlSelect(
      `SELECT test_name, result_value, unit, normal_range, test_date
       FROM bloodtests WHERE patient_id = :pid ORDER BY test_date DESC LIMIT 10`,
      { pid: id }
    ),
    courseApi.sqlSelect(
      `SELECT test_type, result, vision_metric, vision_score, test_date, comments
       FROM eye_test WHERE patient_id = :pid ORDER BY test_date DESC LIMIT 10`,
      { pid: id }
    ),
    courseApi.sqlSelect(
      `SELECT symptoms, ctas_urgency_level, risk_score, queue_name, status,
              clinical_summary, recommended_action, check_in_time, completed_at
       FROM healthcare_records WHERE patient_id = :pid
       ORDER BY completed_at DESC, check_in_time DESC LIMIT 3`,
      { pid: id }
    ),
    courseApi.sqlSelect(
      `SELECT test_type, department, priority, status, date_requested, result_date, clinical_info, notes
       FROM requisition_form WHERE patient_id = :pid ORDER BY date_requested DESC LIMIT 8`,
      { pid: id }
    ),
    courseApi.sqlSelect(
      `SELECT diagnosis_code, diagnosis_description, diagnosis_date
       FROM diagnosis WHERE patient_id = :pid ORDER BY diagnosis_date DESC LIMIT 8`,
      { pid: id }
    ),
    courseApi.sqlSelect(
      `SELECT blood_pressure, heart_rate, temperature, respiratory_rate, recorded_on, notes
       FROM vitals_history WHERE patient_id = :pid ORDER BY recorded_on DESC LIMIT 5`,
      { pid: id }
    ),
    courseApi.sqlSelect(
      `SELECT ecg_result, recorded_on, comments
       FROM ecg WHERE patient_id = :pid ORDER BY recorded_on DESC LIMIT 3`,
      { pid: id }
    ),
    courseApi.sqlSelect(
      `SELECT relation, \`condition\`, notes FROM family_history WHERE patient_id = :pid LIMIT 6`,
      { pid: id }
    ),
    courseApi.sqlSelect(
      `SELECT surgery_type, surgery_date, surgeon_name, hospital_name, recovery_status, notes
       FROM surgical_history WHERE patient_id = :pid ORDER BY surgery_date DESC LIMIT 5`,
      { pid: id }
    ),
    courseApi.sqlSelect(
      `SELECT heart_rate, steps, calories, sleep, timestamp, recorded_on,
              resting_heart_rate, hrv_sdnn, respiratory_rate, stress_score
       FROM wearable_vitals WHERE patient_id = :pid ORDER BY timestamp DESC LIMIT 20`,
      { pid: id }
    ),
    courseApi.sqlSelect(
      `SELECT workout_type, start_time, end_time, duration_seconds, distance_meters,
              active_energy_kcal, average_heart_rate_bpm, max_heart_rate_bpm, source_device_name
       FROM wearable_workouts WHERE patient_id = :pid ORDER BY start_time DESC LIMIT 8`,
      { pid: id }
    ),
  ]);

  const visits = appointments.map((a) => ({
    datetime: a.datetime,
    status: a.status,
    observations: null,
  }));

  const testResults = normalizeTestResults({ labTests, bloodTests, eyeTests });

  return normalizeChart(id, patient, allergies, history, visits, prescriptions, testResults, {
    priorTriage,
    testOrders,
    diagnoses,
    vitals,
    ecgResults,
    familyHistory,
    surgicalHistory,
    wearableVitals,
    wearableWorkouts,
  });
}

async function fetchChartContext(patientId) {
  const id = parseInt(String(patientId || "").trim(), 10);
  if (!Number.isFinite(id) || id <= 0) return null;

  if (courseApi.useCourseApi()) {
    return fetchChartContextFromCourseApi(id);
  }
  return fetchChartContextFromMysql(id);
}

function chartContextToPromptBlock(chart, options = {}) {
  if (!chart) return "";

  const visitRound = Number(options.visitRound) === 1 ? 1 : 2;

  const lines = [
    "",
    "--- PATIENT CHART CONTEXT (from EHR; use this to avoid redundant questions) ---",
    `Patient ID: ${chart.patientId}`,
    `Name: ${chart.displayName || "Unknown"}`,
  ];

  const demo = [];
  if (chart.demographics.age != null) demo.push(`Age ${chart.demographics.age}`);
  if (chart.demographics.gender) demo.push(String(chart.demographics.gender));
  if (chart.demographics.dateOfBirth) demo.push(`DOB ${chart.demographics.dateOfBirth}`);
  if (chart.demographics.bloodGroup) demo.push(`Blood type ${chart.demographics.bloodGroup}`);
  if (demo.length) lines.push(`Demographics: ${demo.join(", ")}`);

  if (visitRound === 2 && chart.priorTriage?.length) {
    lines.push("Prior triage / acute care visits (follow-up context):");
    chart.priorTriage.forEach((t) => {
      const header = [t.date, t.status, t.queue, t.urgencyLevel != null ? `CTAS ${t.urgencyLevel}` : null]
        .filter(Boolean)
        .join(" | ");
      if (header) lines.push(`  - ${header}`);
      if (t.symptoms) lines.push(`    Presenting symptoms: ${t.symptoms}`);
      else if (t.visitReason) lines.push(`    Visit reason: ${t.visitReason}`);
      if (t.clinicalSummary) lines.push(`    Summary: ${t.clinicalSummary}`);
      if (t.recommendedAction) lines.push(`    Prior plan: ${t.recommendedAction}`);
    });
  }

  if (chart.diagnoses?.length) {
    lines.push("Documented diagnoses:");
    chart.diagnoses.forEach((d) => {
      const parts = [d.code, d.description, d.date].filter(Boolean);
      if (parts.length) lines.push(`  - ${parts.join(" | ")}`);
    });
  }

  if (chart.familyHistory?.length) {
    lines.push("Family history:");
    chart.familyHistory.forEach((f) => {
      const parts = [f.relation, f.condition, f.notes].filter(Boolean);
      if (parts.length) lines.push(`  - ${parts.join(" | ")}`);
    });
  }

  if (chart.surgicalHistory?.length) {
    lines.push("Surgical history:");
    chart.surgicalHistory.forEach((s) => {
      const parts = [s.type, s.date, s.recoveryStatus, s.hospital].filter(Boolean);
      if (parts.length) lines.push(`  - ${parts.join(" | ")}`);
      if (s.notes) lines.push(`    Note: ${s.notes}`);
    });
  }

  if (chart.allergies.length) {
    lines.push(
      "Allergies: " +
        chart.allergies
          .map((a) => a.name + (a.severity ? ` (${a.severity})` : ""))
          .join("; ")
    );
  } else {
    lines.push("Allergies: none documented in chart");
  }

  if (chart.prescriptions.length) {
    lines.push("Current/recent prescriptions:");
    chart.prescriptions.forEach((rx) => {
      const parts = [rx.description, rx.dose, rx.frequency, rx.route, rx.status].filter(Boolean);
      if (parts.length) lines.push(`  - ${parts.join(" | ")}`);
    });
  } else {
    lines.push("Current/recent prescriptions: none documented in chart");
  }

  if (chart.medicalHistory.length) {
    lines.push("Medical history:");
    chart.medicalHistory.forEach((h) => {
      const parts = [h.description, h.treatment, h.status, h.notes].filter(Boolean);
      if (parts.length) lines.push(`  - ${parts.join(" | ")}`);
    });
  } else {
    lines.push("Medical history: none documented in chart");
  }

  if (visitRound === 2 && chart.testOrders?.length) {
    lines.push("Test orders / requisitions (may link to results below):");
    chart.testOrders.forEach((o) => {
      const parts = [o.testType, o.department, o.priority, o.status, o.date].filter(Boolean);
      if (parts.length) lines.push(`  - ${parts.join(" | ")}`);
      if (o.clinicalInfo) lines.push(`    Clinical info: ${o.clinicalInfo}`);
      if (o.resultDate) lines.push(`    Result date: ${o.resultDate}`);
    });
  }

  if (visitRound === 2 && chart.testResults?.length) {
    lines.push("Prior tests and results (from prior visit / orders — review with the patient):");
    chart.testResults.forEach((t) => {
      const parts = [t.category, t.testName, t.result, t.status, t.date].filter(Boolean);
      if (parts.length) lines.push(`  - ${parts.join(" | ")}`);
      if (t.details) lines.push(`    Details: ${t.details}`);
      if (t.comments) lines.push(`    Note: ${t.comments}`);
    });
  } else if (visitRound === 2) {
    lines.push("Prior tests and results: none documented in chart");
  }

  const vitalsWithData = (chart.vitals || []).filter(
    (v) => v.bloodPressure || v.heartRate != null || v.temperature != null || v.respiratoryRate != null
  );
  if (visitRound === 2 && vitalsWithData.length) {
    lines.push("Recent vitals:");
    vitalsWithData.forEach((v) => {
      const parts = [
        v.date,
        v.bloodPressure && `BP ${v.bloodPressure}`,
        v.heartRate != null && `HR ${v.heartRate}`,
        v.temperature != null && `Temp ${v.temperature}`,
        v.respiratoryRate != null && `RR ${v.respiratoryRate}`,
      ].filter(Boolean);
      if (parts.length) lines.push(`  - ${parts.join(" | ")}`);
    });
  }

  if (visitRound === 2 && chart.wearableVitals?.length) {
    const wv = chart.wearableVitals;
    const hrs = wv.map((r) => r.heartRate).filter((n) => n != null);
    const sleeps = wv.map((r) => r.sleepHours).filter((n) => Number.isFinite(n));
    const summaryParts = [];
    if (hrs.length) {
      const avgHr = Math.round(hrs.reduce((a, b) => a + b, 0) / hrs.length);
      summaryParts.push(`HR avg ${avgHr} bpm (range ${Math.min(...hrs)}–${Math.max(...hrs)})`);
    }
    if (sleeps.length) {
      const avgSleep = (sleeps.reduce((a, b) => a + b, 0) / sleeps.length).toFixed(1);
      summaryParts.push(`sleep avg ${avgSleep} hrs`);
    }
    const latest = wv[0];
    if (latest?.steps != null) summaryParts.push(`latest steps ${latest.steps}`);
    lines.push(
      `Wearable vitals (${wv.length} recent readings${summaryParts.length ? "; " + summaryParts.join("; ") : ""}):`
    );
    wv.slice(0, 6).forEach((r) => {
      const parts = [
        r.date,
        r.heartRate != null && `HR ${r.heartRate}`,
        r.steps != null && `steps ${r.steps}`,
        r.sleepHours != null && `sleep ${r.sleepHours}h`,
        r.calories != null && `${r.calories} kcal`,
        r.restingHeartRate != null && `resting HR ${r.restingHeartRate}`,
      ].filter(Boolean);
      if (parts.length) lines.push(`  - ${parts.join(" | ")}`);
    });
  }

  if (visitRound === 2 && chart.wearableWorkouts?.length) {
    lines.push("Wearable workouts:");
    chart.wearableWorkouts.forEach((w) => {
      const parts = [
        w.date,
        w.type,
        w.durationMinutes != null && `${w.durationMinutes} min`,
        w.distanceKm != null && `${w.distanceKm} km`,
        w.calories != null && `${w.calories} kcal`,
        w.avgHeartRate != null && `avg HR ${w.avgHeartRate}`,
      ].filter(Boolean);
      if (parts.length) lines.push(`  - ${parts.join(" | ")}`);
      if (w.device) lines.push(`    Device: ${w.device}`);
    });
  }

  if (visitRound === 2 && chart.ecgResults?.length) {
    lines.push("ECG results:");
    chart.ecgResults.forEach((e) => {
      const parts = [e.date, e.result].filter(Boolean);
      if (parts.length) lines.push(`  - ${parts.join(" | ")}`);
      if (e.comments) lines.push(`    Note: ${e.comments}`);
    });
  }

  if (visitRound === 2 && chart.recentVisits.length) {
    lines.push("Recent visits / appointments:");
    chart.recentVisits.forEach((v) => {
      lines.push(`  - ${v.date || "unknown date"}: ${v.reason || "visit"}`);
      if (v.observations) lines.push(`    Notes: ${v.observations}`);
    });
  } else if (visitRound === 2) {
    lines.push("Recent visits: none documented in chart");
  }

  if (visitRound === 1) {
    lines.push(
      "--- END CHART CONTEXT ---",
      "ROUND 1 — INITIAL VISIT: Use demographics, allergies, medical history, and diagnoses only to avoid redundant questions.",
      "Do NOT mention prior triage records, recent visits, past episodes, or old test results in your opening.",
      "Do NOT say 'good to see you again' or frame this as a follow-up.",
      "Opening: greet by name (if known), then ask what brings them in today — use TODAY'S REASON FOR VISIT from scheduling.",
      "Let the patient define today's chief concern; do not assume it matches historical chart entries.",
      "You may ask neutrally about past similar symptoms only if clinically relevant — never present old chart data as today's agenda.",
      "MEDICATION RULE: If prescriptions are listed and relevant to today's concern, reference them briefly. If none documented, say so before asking about meds.",
      "Do NOT volunteer old lab or wearable results unless the patient's concern or scheduling reason makes them relevant."
    );
  } else {
    lines.push(
      "--- END CHART CONTEXT ---",
      "Use this chart silently to guide your questions — do NOT read it aloud like a list on your first greeting.",
      "Opening: greet by name and in one sentence say what you're following up on (prior triage symptoms, last visit reason, or recent tests above).",
      "Before the bridge line: ask if there is anything else they want to talk about.",
      "Bridge only: one moment while the plan is prepared — do not state the final plan during the interview.",
      "The full patient-friendly recommendation is delivered automatically after the bridge.",
      "You are the clinician for this visit — do not name or defer to other doctors in what you say to the patient.",
      "MEDICATION RULE: If prescriptions are listed above, name them. If 'none documented in chart', say that aloud before asking anything about meds (e.g. 'I don't see any medications on your chart').",
      "LAB RESULT RULE: If any test is Abnormal, Borderline, High, Low, Pending, or Needs Follow-up, mention it. Never say 'all tests normal' unless everything above is truly reassuring. 'Negative' on one test is not 'all normal'.",
      "WEARABLE RULE: If wearable vitals or workouts are listed above, you may reference trends (heart rate, sleep, activity) when clinically relevant — cite specific values from the chart."
    );
  }

  return lines.join("\n");
}

module.exports = { fetchChartContext, chartContextToPromptBlock };
