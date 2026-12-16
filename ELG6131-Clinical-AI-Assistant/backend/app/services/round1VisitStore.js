const courseApi = require("./courseApiClient");

const DISPOSITION_LABEL = {
  home: "Discharge / go home",
  refer: "Further testing",
  meds: "Medication management",
  discharge: "Discharge / go home",
  treat: "Medication management",
};

function combineDateTime(dateStr, timeStr) {
  if (dateStr && timeStr) {
    const d = new Date(`${dateStr}T${timeStr}:00`);
    if (!Number.isNaN(d.getTime())) return d.toISOString();
  }
  if (dateStr) {
    const d = new Date(`${dateStr}T12:00:00`);
    if (!Number.isNaN(d.getTime())) return d.toISOString();
  }
  return null;
}

function buildRecommendedAction(doctorVerdict, recommendedNotes) {
  // Keep visit "plan" short — do not dump the full clinical summary here.
  const note = String(recommendedNotes || "").trim();
  const parts = [];
  if (doctorVerdict === "agree") parts.push("Plan accepted");
  else if (doctorVerdict === "partial") parts.push("Plan partially modified");
  else if (doctorVerdict === "disagree") parts.push("Clinician plan (AI plan not accepted)");

  if (note && note.length <= 400) {
    parts.push(note);
  } else if (note) {
    parts.push(note.slice(0, 400).trim() + "…");
  }

  return parts.join(" — ").slice(0, 800) || null;
}

function verdictLabel(doctorVerdict) {
  if (doctorVerdict === "agree") return "Agree with intake summary";
  if (doctorVerdict === "partial") return "Partially agree with intake summary";
  if (doctorVerdict === "disagree") return "Disagree with intake summary";
  return null;
}

/** Richer Visit 1 chart text so healthcare_records carries more than a bare summary. */
function buildRound1ClinicalSummary({
  clinicalSummary,
  reasonForVisit,
  doctorVerdict,
  recommendedNotes,
  transcript,
}) {
  const summary = String(clinicalSummary || "").trim();
  const sections = [];

  // Lead with what was discussed so the chart "Summary" is clinically useful.
  if (summary) {
    sections.push(summary.slice(0, 3000));
  } else {
    sections.push("Visit 1 — Initial intake / triage (no clinical summary provided).");
  }

  const meta = [];
  meta.push("— Visit 1 intake metadata —");
  const concern = String(reasonForVisit || "").trim();
  if (concern && !isGenericVisitReason(concern) && !/chief complaint and intake/i.test(concern)) {
    meta.push(`Documented chief concern: ${concern}`);
  }
  const verdict = verdictLabel(doctorVerdict);
  if (verdict) meta.push(`Clinician review: ${verdict}`);
  const notes = String(recommendedNotes || "").trim();
  if (notes && notes !== "Intake visit saved from Visit Log" && !/^n\/?a$/i.test(notes)) {
    meta.push(`Clinician notes: ${notes.slice(0, 600)}`);
  }
  const tx = String(transcript || "").trim();
  if (tx) {
    const excerpt = tx.length > 500 ? `${tx.slice(0, 500).trim()}…` : tx;
    meta.push(`Interview excerpt:\n${excerpt}`);
  }
  if (meta.length > 1) sections.push(meta.join("\n"));

  return sections.join("\n\n").slice(0, 4000);
}

function deriveVisit1Symptoms({ reasonForVisit, clinicalSummary }) {
  const concern = String(reasonForVisit || "").trim();
  if (
    concern &&
    !isGenericVisitReason(concern) &&
    !/chief complaint and intake/i.test(concern) &&
    !/^initial visit/i.test(concern)
  ) {
    return concern.slice(0, 500);
  }

  const summary = String(clinicalSummary || "").trim();
  if (!summary) return "Clinical intake — symptoms not clearly documented";

  // Prefer a short lead from the generated summary (first meaningful sentence/line).
  const plain = summary
    .replace(/\*\*/g, "")
    .replace(/^#+\s*/gm, "")
    .replace(/\s+/g, " ")
    .trim();
  const sentence = plain.split(/(?<=[.!?])\s+/)[0] || plain;
  return sentence.slice(0, 500);
}

function buildRound1RecommendedAction({
  doctorVerdict,
  recommendedNotes,
  reasonForVisit,
  ctasUrgencyLevel,
  riskScore,
  clinicalSummary,
}) {
  const lines = [];
  lines.push("Visit 1 intake complete");

  const verdict = verdictLabel(doctorVerdict);
  if (verdict) lines.push(verdict);

  const symptomsLine = deriveVisit1Symptoms({ reasonForVisit, clinicalSummary });
  if (symptomsLine) lines.push(`What was discussed: ${symptomsLine}`);

  if (Number.isFinite(ctasUrgencyLevel)) {
    lines.push(`CTAS urgency: ${ctasUrgencyLevel}`);
  }
  if (Number.isFinite(riskScore)) {
    lines.push(`Risk score: ${riskScore}`);
  }

  const notes = String(recommendedNotes || "").trim();
  if (notes && notes !== "Intake visit saved from Visit Log" && !/^n\/?a$/i.test(notes)) {
    lines.push(`Plan / notes: ${notes.slice(0, 500)}`);
  } else if (notes === "Intake visit saved from Visit Log") {
    lines.push("Saved from Visit Log (pending full Doctor Review if not yet completed)");
  }

  lines.push("Next step: Visit 2 follow-up with chart + interview for definitive plan");
  return lines.join("\n").slice(0, 1500);
}

function formatTreatmentPlan(plan) {
  if (!Array.isArray(plan) || !plan.length) return "";
  return plan
    .map((item) => {
      const bits = [
        item.action,
        item.medication || item.name,
        item.dose,
        item.frequency,
        item.duration,
      ]
        .filter(Boolean)
        .join(" · ");
      return bits ? `- ${bits}` : null;
    })
    .filter(Boolean)
    .join("\n");
}

function formatOrderedTests(tests) {
  if (!Array.isArray(tests) || !tests.length) return "";
  return tests
    .map((item) => {
      const bits = [item.test || item.name, item.urgency].filter(Boolean).join(" · ");
      const reason = item.reason ? ` — ${item.reason}` : "";
      return bits ? `- ${bits}${reason}` : null;
    })
    .filter(Boolean)
    .join("\n");
}

function buildRound2RecommendedAction({
  clinicianDisposition,
  comments,
  treatmentPlan,
  orderedTests,
}) {
  const lines = [];
  const disp =
    DISPOSITION_LABEL[clinicianDisposition] || clinicianDisposition || null;
  if (disp) lines.push(disp);

  const planText = formatTreatmentPlan(treatmentPlan);
  if (planText) lines.push(planText);

  const testsText = formatOrderedTests(orderedTests);
  if (testsText) lines.push(testsText);

  const note = String(comments || "").trim();
  if (note) lines.push(`Note: ${note.slice(0, 400)}`);

  return lines.join("\n").slice(0, 1500) || null;
}

function looksLikeSpokenPatientScript(text) {
  const s = String(text || "").trim();
  if (!s) return false;
  if (s.length > 500) return true;
  return /recommendation given to patient|goodbye for now|i'm (glad|starting|recommending)|pharmacy on file|take care[,.]|hang tight/i.test(
    s
  );
}

function isGenericVisitReason(text) {
  const s = String(text || "").trim().toLowerCase();
  if (!s) return true;
  return /^(follow[-\s]?up|visit log|clinical intake|follow-up visit|follow-up test)\b/.test(s)
    || /review prior test/.test(s)
    || /^initial visit/.test(s);
}

function buildRound2ClinicalSummary({
  clinicalSummary,
  clinicianDisposition,
  treatmentPlan,
  orderedTests,
  symptoms,
  reasonForVisit,
}) {
  const bits = [];

  const symptomText = String(symptoms || "").trim();
  if (symptomText && !isGenericVisitReason(symptomText)) {
    bits.push(`Follow-up for ${symptomText}`);
  } else if (reasonForVisit && !isGenericVisitReason(reasonForVisit)) {
    bits.push(`Follow-up for ${String(reasonForVisit).trim()}`);
  } else {
    bits.push("Follow-up visit");
  }

  const disp = DISPOSITION_LABEL[clinicianDisposition] || clinicianDisposition;
  if (disp) bits.push(disp);

  const meds = (treatmentPlan || [])
    .map((item) =>
      [item.medication || item.name, item.dose, item.frequency, item.duration]
        .filter(Boolean)
        .join(" ")
    )
    .filter(Boolean);
  if (meds.length) bits.push(`Medications: ${meds.join("; ")}`);

  const tests = (orderedTests || [])
    .map((item) => item.test || item.name)
    .filter(Boolean);
  if (tests.length) bits.push(`Tests: ${tests.join("; ")}`);

  const fromVisitLog = String(clinicalSummary || "").trim();
  if (
    fromVisitLog &&
    !looksLikeSpokenPatientScript(fromVisitLog) &&
    fromVisitLog.length < 400 &&
    !bits.some((b) => b.includes(fromVisitLog.slice(0, 40)))
  ) {
    bits.push(fromVisitLog);
  }

  return bits.join(". ").replace(/\.\./g, ".") + (bits.length ? "." : "");
}

function resolveSymptoms({ symptoms, reasonForVisit, priorSymptoms }) {
  const candidates = [symptoms, priorSymptoms, reasonForVisit]
    .map((s) => String(s || "").trim())
    .filter(Boolean);

  for (const c of candidates) {
    if (!isGenericVisitReason(c)) return c.slice(0, 2000);
  }
  return candidates[0]?.slice(0, 2000) || "Symptoms not documented";
}

async function saveHealthcareVisit(row) {
  if (!courseApi.useCourseApi()) {
    throw new Error("Visit save requires the course TA API (DATA_SOURCE=course_api).");
  }
  const result = await courseApi.createTableRow("healthcare_records", row);
  return {
    ok: true,
    recordId: result.data?.record_id,
    data: result.data,
    store: "healthcare_records",
  };
}

async function saveRound1Visit(payload) {
  const {
    patientId,
    reasonForVisit,
    clinicalSummary,
    recommendedNotes,
    doctorVerdict,
    visitDate,
    startTime,
    endTime,
    ctasUrgencyLevel,
    riskScore,
    transcript,
  } = payload;

  const now = new Date();
  const checkIn = combineDateTime(visitDate, startTime) || now.toISOString();
  const completed = combineDateTime(visitDate, endTime) || now.toISOString();
  const ctas = Number.isFinite(ctasUrgencyLevel) ? ctasUrgencyLevel : 4;
  const risk = Number.isFinite(riskScore) ? riskScore : 5;

  const symptomText = deriveVisit1Symptoms({
    reasonForVisit,
    clinicalSummary,
  });

  return saveHealthcareVisit({
    patient_id: patientId,
    symptoms: symptomText,
    ctas_urgency_level: ctas,
    risk_score: risk,
    queue_name: "Triage Queue",
    status: "Completed",
    clinical_summary: buildRound1ClinicalSummary({
      clinicalSummary,
      reasonForVisit,
      doctorVerdict,
      recommendedNotes,
      transcript,
    }),
    recommended_action: buildRound1RecommendedAction({
      doctorVerdict,
      recommendedNotes,
      reasonForVisit,
      ctasUrgencyLevel: ctas,
      riskScore: risk,
      clinicalSummary,
    }),
    check_in_time: checkIn,
    consultation_started_at: startTime ? checkIn : null,
    completed_at: completed,
  });
}

/**
 * Visit 2 follow-up visit → healthcare_records (clinical visit trail).
 * Separate from patient_feedback (training / evaluation).
 */
async function saveRound2Visit(payload) {
  const {
    patientId,
    reasonForVisit,
    symptoms,
    priorSymptoms,
    clinicalSummary,
    patientSpoken,
    aiRecommendation,
    clinicianDisposition,
    doctorVerdict,
    comments,
    treatmentPlan,
    orderedTests,
    visitDate,
    startTime,
    endTime,
  } = payload;

  const now = new Date();
  const checkIn = combineDateTime(visitDate, startTime) || now.toISOString();
  const completed = combineDateTime(visitDate, endTime) || now.toISOString();

  let resolvedPriorSymptoms = priorSymptoms;
  if (!resolvedPriorSymptoms && patientId) {
    try {
      const rows = await courseApi.sqlSelect(
        `SELECT symptoms FROM healthcare_records
         WHERE patient_id = :pid
         ORDER BY completed_at DESC, check_in_time DESC
         LIMIT 5`,
        { pid: patientId }
      );
      resolvedPriorSymptoms = (rows || [])
        .map((r) => String(r.symptoms || "").trim())
        .find((s) => s && !isGenericVisitReason(s)) || null;
    } catch (err) {
      console.error("saveRound2Visit prior symptoms lookup:", err.message);
    }
  }

  const symptomText = resolveSymptoms({
    symptoms,
    reasonForVisit,
    priorSymptoms: resolvedPriorSymptoms,
  });

  const summary = buildRound2ClinicalSummary({
    clinicalSummary,
    clinicianDisposition,
    treatmentPlan,
    orderedTests,
    symptoms: symptomText,
    reasonForVisit,
  }).slice(0, 2000);

  // patientSpoken / aiRecommendation are for the live interview only — not chart storage.
  void patientSpoken;
  void aiRecommendation;
  void doctorVerdict;

  return saveHealthcareVisit({
    patient_id: patientId,
    symptoms: symptomText,
    ctas_urgency_level: 4,
    risk_score: 5,
    queue_name: "Follow-up Queue",
    status: "Completed",
    clinical_summary: summary,
    recommended_action: buildRound2RecommendedAction({
      clinicianDisposition,
      comments,
      treatmentPlan,
      orderedTests,
    }),
    check_in_time: checkIn,
    consultation_started_at: startTime ? checkIn : null,
    completed_at: completed,
  });
}

module.exports = { saveRound1Visit, saveRound2Visit };
