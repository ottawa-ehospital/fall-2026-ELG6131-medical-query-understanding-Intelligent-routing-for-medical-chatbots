const mysql = require("../models/dbConnection");
const courseApi = require("./courseApiClient");

let triageReviewsTableReady = false;

async function ensureMysqlReviewTable() {
  if (triageReviewsTableReady) return;
  await mysql.query(`
    CREATE TABLE IF NOT EXISTS ai_triage_reviews (
      id INT AUTO_INCREMENT PRIMARY KEY,
      patient_id INT NOT NULL,
      doctor_id INT NULL,
      ai_disposition VARCHAR(32) NULL,
      ai_recommendation TEXT NULL,
      clinician_disposition VARCHAR(32) NOT NULL,
      agree_with_ai VARCHAR(16) NOT NULL,
      rating TINYINT NOT NULL,
      comments TEXT NULL,
      transcript TEXT NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )
  `);
  triageReviewsTableReady = true;
}

async function saveTriageReview(payload) {
  const {
    patientId,
    doctorId,
    aiDisposition,
    aiRecommendation,
    clinicianDisposition,
    agreeWithAi,
    rating,
    comments,
    transcript,
    healthcareRecordId,
  } = payload;

  if (courseApi.useCourseApi()) {
    const reviewPayload = {
      type: "ai_triage_review",
      patientId,
      doctorId: doctorId || null,
      aiDisposition: aiDisposition || null,
      aiRecommendation: aiRecommendation || null,
      clinicianDisposition,
      agreeWithAi,
      transcript: transcript || null,
      comments: comments || null,
      healthcareRecordId: healthcareRecordId || null,
    };

    // record_id is a FK to healthcare_records.record_id — NOT patient_id.
    // Sending patient_id as record_id causes TA API Internal Server Error.
    const row = {
      feedback_message: JSON.stringify(reviewPayload),
      rating,
      condition_update: `${clinicianDisposition} | agree:${agreeWithAi}${
        aiDisposition ? ` | ai:${aiDisposition}` : ""
      } | patient:${patientId}`,
      created_time: new Date().toISOString(),
      alert_required: agreeWithAi === "no" ? 1 : 0,
      alert_reason:
        agreeWithAi === "no" ? "Clinician disagreed with AI triage recommendation" : null,
    };

    if (healthcareRecordId != null && Number.isFinite(Number(healthcareRecordId))) {
      row.record_id = Number(healthcareRecordId);
    }

    const result = await courseApi.createTableRow("patient_feedback", row);

    return { ok: true, reviewId: result.data?.feedback_id, store: "patient_feedback" };
  }

  await ensureMysqlReviewTable();
  const did = doctorId != null && doctorId !== "" ? parseInt(doctorId, 10) : null;
  const result = await mysql.query(
    `INSERT INTO ai_triage_reviews
      (patient_id, doctor_id, ai_disposition, ai_recommendation, clinician_disposition,
       agree_with_ai, rating, comments, transcript)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      patientId,
      Number.isFinite(did) ? did : null,
      aiDisposition || null,
      aiRecommendation || null,
      clinicianDisposition,
      agreeWithAi,
      rating,
      comments || null,
      transcript || null,
    ]
  );
  return { ok: true, reviewId: result.insertId, store: "ai_triage_reviews" };
}

module.exports = { saveTriageReview };
