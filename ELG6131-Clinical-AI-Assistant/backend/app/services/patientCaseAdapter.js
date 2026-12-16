/**
 * Maps EHR chart context + follow-up interview into the PatientCase shape
 * used by the reasoning agent (aligned with partner's schema.py).
 */

function parseBloodPressure(bp) {
  if (!bp) return { systolic: null, diastolic: null };
  const m = String(bp).match(/(\d+(?:\.\d+)?)\s*[/]\s*(\d+(?:\.\d+)?)/);
  if (!m) return { systolic: null, diastolic: null };
  return { systolic: parseFloat(m[1]), diastolic: parseFloat(m[2]) };
}

function inferLabFlag(result, referenceRange) {
  const valStr = String(result || "").trim();
  const num = parseFloat(valStr.replace(/[^\d.-]/g, ""));
  if (!referenceRange || !Number.isFinite(num)) return null;

  const range = String(referenceRange);
  const between = range.match(/([\d.]+)\s*[-–]\s*([\d.]+)/);
  if (between) {
    const low = parseFloat(between[1]);
    const high = parseFloat(between[2]);
    if (num < low) return "low";
    if (num > high) return "high";
    return "normal";
  }
  if (/negative/i.test(range) && /positive/i.test(valStr)) return "high";
  if (/negative/i.test(range) && /negative/i.test(valStr)) return "normal";
  return null;
}

function latestVitals(chart) {
  const rows = chart?.vitals || [];
  if (!rows.length) return null;
  const v = rows[0];
  const bp = parseBloodPressure(v.bloodPressure);
  return {
    heart_rate: v.heartRate != null ? Number(v.heartRate) : null,
    systolic_bp: bp.systolic,
    diastolic_bp: bp.diastolic,
    respiratory_rate: v.respiratoryRate != null ? Number(v.respiratoryRate) : null,
    temperature_c: v.temperature != null ? Number(v.temperature) : null,
    spo2: null,
  };
}

function buildEcgResults(chart) {
  return (chart?.ecgResults || []).map((e) => {
    const value = [e.result, e.comments].filter(Boolean).join(e.result && e.comments ? " — " : "");
    if (!value) return null;
    return {
      name: e.date ? `ECG (${e.date})` : "ECG",
      value,
      reference_range: null,
      flag: /abnormal|ischemia|st depression|st elevation/i.test(value) ? "abnormal" : null,
    };
  }).filter(Boolean);
}

function buildTestResults(chart) {
  const out = [];
  for (const e of buildEcgResults(chart)) out.push(e);
  for (const t of chart?.testResults || chart?.labResults || []) {
    const name = t.testName || t.testType || t.category || "Test";
    const value = String(t.result || "").trim();
    if (!value) continue;
    const referenceRange =
      t.details?.replace(/^Normal range:\s*/i, "") ||
      t.normal_range ||
      null;
    const flag =
      t.status?.toLowerCase() ||
      inferLabFlag(value, referenceRange) ||
      (t.comments?.toLowerCase().includes("abnormal") ? "abnormal" : null);
    out.push({
      name,
      value,
      reference_range: referenceRange,
      flag,
      comments: t.comments || t.details || null,
    });
  }
  return out.slice(0, 12);
}

function buildMedications(chart) {
  return (chart?.prescriptions || []).map((rx) => ({
    name: rx.description || rx.medicine_name || "Medication",
    dose: rx.dose || rx.dosage || null,
    response: rx.status === "active" ? "no_change" : null,
  }));
}

function numericAvg(values) {
  const nums = values.filter((n) => Number.isFinite(n));
  if (!nums.length) return null;
  return Math.round((nums.reduce((a, b) => a + b, 0) / nums.length) * 10) / 10;
}

function buildWearableSummary(chart) {
  const readings = chart?.wearableVitals || [];
  const workouts = chart?.wearableWorkouts || [];
  if (!readings.length && !workouts.length) return null;

  const heartRates = readings.map((r) => r.heartRate).filter((n) => n != null);
  const sleepHours = readings.map((r) => r.sleepHours).filter((n) => Number.isFinite(n));
  const steps = readings.map((r) => r.steps).filter((n) => n != null);

  return {
    readings_count: readings.length,
    latest_reading: readings[0]
      ? {
          date: readings[0].date,
          heart_rate_bpm: readings[0].heartRate,
          steps: readings[0].steps,
          sleep_hours: readings[0].sleepHours,
          calories: readings[0].calories,
          resting_heart_rate_bpm: readings[0].restingHeartRate,
        }
      : null,
    trends: {
      avg_heart_rate_bpm: numericAvg(heartRates),
      min_heart_rate_bpm: heartRates.length ? Math.min(...heartRates) : null,
      max_heart_rate_bpm: heartRates.length ? Math.max(...heartRates) : null,
      avg_sleep_hours: numericAvg(sleepHours),
      avg_steps: numericAvg(steps),
    },
    recent_readings: readings.slice(0, 10).map((r) => ({
      date: r.date,
      heart_rate_bpm: r.heartRate,
      steps: r.steps,
      sleep_hours: r.sleepHours,
      calories: r.calories,
    })),
    workouts_count: workouts.length,
    recent_workouts: workouts.slice(0, 5).map((w) => ({
      date: w.date,
      type: w.type,
      duration_minutes: w.durationMinutes,
      distance_km: w.distanceKm,
      calories: w.calories,
      avg_heart_rate_bpm: w.avgHeartRate,
    })),
  };
}

function buildEhrSummary(chart, clinicalSummary) {
  if (clinicalSummary?.trim()) return clinicalSummary.trim();

  const parts = [];
  const triage = chart?.priorTriage?.[0];
  if (triage?.clinicalSummary) parts.push(triage.clinicalSummary);
  if (triage?.symptoms) parts.push(`Prior symptoms: ${triage.symptoms}`);
  if (chart?.diagnoses?.[0]?.description) {
    parts.push(`Diagnosis on chart: ${chart.diagnoses[0].description}`);
  }
  if (chart?.medicalHistory?.length) {
    const conditions = chart.medicalHistory
      .slice(0, 3)
      .map((h) => h.description)
      .filter(Boolean)
      .join("; ");
    if (conditions) parts.push(`Medical history: ${conditions}`);
  }
  return parts.join(" ") || null;
}

function buildProvisionalDiagnosis(chart) {
  if (chart?.diagnoses?.[0]?.description) return chart.diagnoses[0].description;
  const triage = chart?.priorTriage?.[0];
  if (triage?.clinicalSummary) return triage.clinicalSummary.slice(0, 200);
  return null;
}

/**
 * @param {object} opts
 * @param {string|number} opts.patientId
 * @param {object|null} opts.chart - from fetchChartContext
 * @param {string} opts.transcript - follow-up interview transcript
 * @param {string} [opts.reasonForVisit]
 * @param {string} [opts.clinicalSummary]
 * @param {string} [opts.interviewRecommendation] - voice AI closing text (context only)
 */
function buildPatientCase({
  patientId,
  chart,
  transcript,
  reasonForVisit,
  clinicalSummary,
  interviewRecommendation,
}) {
  const vitals = latestVitals(chart);
  const followupNotes = [
    interviewRecommendation ? `Interview closing recommendation: ${interviewRecommendation}` : "",
    transcript ? `Follow-up interview transcript:\n${transcript.slice(0, 8000)}` : "",
  ]
    .filter(Boolean)
    .join("\n\n");

  return {
    patient_id: String(patientId),
    first_visit: {
      provisional_diagnosis: buildProvisionalDiagnosis(chart),
      age: chart?.demographics?.age ?? null,
      sex: chart?.demographics?.gender ?? null,
      chief_concern: reasonForVisit || chart?.priorTriage?.[0]?.symptoms || null,
      ehr_summary: buildEhrSummary(chart, clinicalSummary),
      vitals: vitals && Object.values(vitals).some((v) => v != null) ? vitals : null,
      wearable: buildWearableSummary(chart),
    },
    followup: {
      test_results: buildTestResults(chart),
      medications: buildMedications(chart),
      pending_test_orders: (chart?.testOrders || []).slice(0, 6).map((o) => ({
        test: o.testType,
        department: o.department,
        priority: o.priority,
        status: o.status,
        date_requested: o.date,
      })),
      notes: followupNotes || null,
    },
  };
}

module.exports = { buildPatientCase };
