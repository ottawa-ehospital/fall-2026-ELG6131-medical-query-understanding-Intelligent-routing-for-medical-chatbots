const express = require("express");
const router = express.Router();
const { buildInstructions } = require("../services/instructions");
const { fetchChartContext } = require("../services/chartContext");
const { saveTriageReview } = require("../services/triageReviewStore");
const { saveRound1Visit, saveRound2Visit } = require("../services/round1VisitStore");
const { runReasoningAgent } = require("../services/reasoningAgent");
const { extractOrderWithLLM, FORM_TYPES: ORDER_FORM_TYPES } = require("../services/orderExtractor");
const courseApi = require("../services/courseApiClient");
const https = require("https");
const axios = require("axios");

// ==============================
// OpenAI Realtime: mint client secret (ephemeral key)
// ==============================

function postJson(url, headers, bodyObj) {
  return new Promise((resolve, reject) => {
    try {
      const u = new URL(url);
      const body = JSON.stringify(bodyObj);

      const req = https.request(
        {
          hostname: u.hostname,
          path: u.pathname + u.search,
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Content-Length": Buffer.byteLength(body),
            ...headers,
          },
        },
        (res) => {
          let data = "";
          res.on("data", (chunk) => (data += chunk));
          res.on("end", () => {
            try {
              const parsed = JSON.parse(data || "{}");
              if (res.statusCode >= 200 && res.statusCode < 300) {
                resolve(parsed);
              } else {
                reject({
                  statusCode: res.statusCode,
                  error: parsed,
                });
              }
            } catch (e) {
              reject({ statusCode: res.statusCode, error: data });
            }
          });
        }
      );

      req.on("error", reject);
      req.write(body);
      req.end();
    } catch (err) {
      reject(err);
    }
  });
}

/**
 * GET /realtime/client-secret?mode=doctor|patient
 *
 * Returns: JSON from OpenAI that includes `client_secret.value`
 * Frontend uses that ephemeral secret to connect to Realtime.
 */
router.get("/realtime/client-secret", async (req, res) => {
  try {
    const apiKey = (process.env.OPENAI_API_KEY || "").trim();
    if (!apiKey) {
      return res.status(500).json({
        error: "Missing OPENAI_API_KEY in environment variables",
      });
    }

    const mode = (req.query.mode || "patient").toLowerCase();
    const patientId = req.query.patientId;
    const reasonForVisit = req.query.reasonForVisit;
    const visitRound = req.query.visitRound;

    const instructions = await buildInstructions(mode, patientId, { reasonForVisit, visitRound });
    if (!instructions || instructions.trim().length === 0) {
      throw new Error('Prompt file empty or missing');
    }

    const sessionConfig = {
      session: {
        type: "realtime",
        model: "gpt-realtime",
        instructions,
        audio: {
          input: {
            turn_detection: { type: "server_vad" },
            transcription: { model: "gpt-4o-mini-transcribe" },
          },
          output: { voice: "verse" },
        },
      },
    };

    const data = await postJson(
      "https://api.openai.com/v1/realtime/client_secrets",
      {
        Authorization: `Bearer ${apiKey}`,
      },
      sessionConfig
    );

    // Return the full payload (includes client_secret + expires_at)
    return res.json(data);
  } catch (err) {
    console.error("Realtime client secret error:", err);
    return res.status(500).json({
      error: "Failed to create realtime client secret",
      details: err?.error || err,
    });
  }
});

router.post(
  "/realtime/sdp",
  express.text({ type: "application/sdp" }),
  async (req, res) => {
    try {
      const apiKey = (process.env.OPENAI_API_KEY || "").trim();
      if (!apiKey) {
        return res.status(500).send("Missing OPENAI_API_KEY");
      }

      const model = (req.query.model || "gpt-realtime").toString();
      const mode = (req.query.mode || "patient").toString().toLowerCase();
      const patientId = req.query.patientId;
      const reasonForVisit = req.query.reasonForVisit;
      const visitRound = req.query.visitRound;
      const offerSdp = req.body;

      if (!offerSdp || typeof offerSdp !== "string") {
        return res.status(400).send("Missing offer SDP body");
      }

      const instructions = await buildInstructions(mode, patientId, { reasonForVisit, visitRound });

      const sessionConfig = {
        type: "realtime",
        model,
        instructions,
        audio: {
          input: {
            turn_detection: { type: "server_vad" },
            transcription: { model: "gpt-4o-mini-transcribe" },
          },
          output: { voice: "verse" },
        },
      };

      const formData = new FormData();
      formData.set("sdp", offerSdp);
      formData.set("session", JSON.stringify(sessionConfig));

      const openAiRes = await fetch("https://api.openai.com/v1/realtime/calls", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          Accept: "application/sdp",
        },
        body: formData,
      });

      const answerSdp = await openAiRes.text();
      if (!openAiRes.ok) {
        throw new Error(`OpenAI SDP exchange failed (${openAiRes.status}): ${answerSdp}`);
      }

      res.setHeader("Content-Type", "application/sdp");
      return res.status(200).send(answerSdp);
    } catch (err) {
      console.error("Realtime SDP relay error:", err);
      return res.status(500).send(err?.message || "SDP relay failed");
    }
  }
);

router.get("/get-instructions", async (req, res) => {
  const mode = (req.query.mode || "patient").toLowerCase();
  const patientId = req.query.patientId;
  const reasonForVisit = req.query.reasonForVisit;
  const visitRound = req.query.visitRound;

  try {
    const instructions = await buildInstructions(mode, patientId, { reasonForVisit, visitRound });
    res.json({ instructions });
  } catch (err) {
    console.error("get-instructions error:", err);
    res.status(404).json({ error: "Instructions file not found" });
  }
});

/**
 * GET /chart-context?patientId=123
 * Returns structured EHR snapshot for UI preview and debugging.
 */
router.get("/chart-context", async (req, res) => {
  const patientId = req.query.patientId;
  if (!patientId) {
    return res.status(400).json({ error: "patientId is required" });
  }

  try {
    const chart = await fetchChartContext(patientId);
    if (!chart) {
      return res.status(404).json({ error: "Patient not found" });
    }
    return res.json({ chart });
  } catch (err) {
    console.error("chart-context error:", err);
    const code = err?.code || "";
    if (code === "ETIMEDOUT" || code === "ECONNREFUSED" || code === "ENOTFOUND") {
      return res.status(503).json({
        error: courseApi.useCourseApi()
          ? "Cannot reach the course TA API. Check COURSE_API_BASE_URL and your network."
          : "Cannot reach the EHR database. Connect to your school VPN or campus network, then restart the backend.",
        details: code,
      });
    }
    return res.status(500).json({
      error: "Failed to load chart context",
      details: err?.message,
    });
  }
});

/**
 * POST /triage-review
 * Visit 2: saves (1) clinician evaluation → patient_feedback
 *          and (2) clinical visit / recommendation → healthcare_records
 */
router.post("/triage-review", async (req, res) => {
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
    symptoms,
    reasonForVisit,
    clinicalSummary,
    patientSpoken,
    treatmentPlan,
    orderedTests,
    doctorVerdict,
    visitDate,
    startTime,
    endTime,
    saveVisit = true,
  } = req.body || {};

  const pid = parseInt(String(patientId || "").trim(), 10);
  if (!Number.isFinite(pid) || pid <= 0) {
    return res.status(400).json({ error: "Valid patientId is required" });
  }
  if (!clinicianDisposition || !agreeWithAi || !rating) {
    return res.status(400).json({ error: "clinicianDisposition, agreeWithAi, and rating are required" });
  }
  const ratingNum = parseInt(rating, 10);
  if (!Number.isFinite(ratingNum) || ratingNum < 1 || ratingNum > 5) {
    return res.status(400).json({ error: "rating must be between 1 and 5" });
  }

  try {
    // Save clinical visit first so feedback can link via healthcare_records.record_id
    let visit = null;
    if (saveVisit !== false) {
      try {
        visit = await saveRound2Visit({
          patientId: pid,
          reasonForVisit,
          symptoms,
          clinicalSummary,
          patientSpoken,
          aiRecommendation,
          clinicianDisposition,
          doctorVerdict:
            doctorVerdict ||
            (agreeWithAi === "yes" ? "agree" : agreeWithAi === "partial" ? "partial" : "disagree"),
          comments,
          treatmentPlan,
          orderedTests,
          visitDate,
          startTime,
          endTime,
        });
      } catch (visitErr) {
        console.error("triage-review visit save error:", visitErr);
        return res.status(500).json({
          error: "Failed to save Visit 2 to healthcare_records",
          details: visitErr.message,
        });
      }
    }

    const feedback = await saveTriageReview({
      patientId: pid,
      doctorId,
      aiDisposition,
      aiRecommendation,
      clinicianDisposition,
      agreeWithAi,
      rating: ratingNum,
      comments,
      transcript,
      healthcareRecordId: visit?.recordId || null,
    });

    return res.json({
      ok: true,
      feedback,
      visit,
      store: {
        feedback: feedback.store,
        visit: visit?.store || null,
      },
    });
  } catch (err) {
    console.error("triage-review error:", err);
    return res.status(500).json({ error: "Failed to save clinician review", details: err.message });
  }
});

/**
 * POST /visit-log
 * Saves Visit Log notes to healthcare_records (Visit 1/2 Visit Log, Doctor Diagnostic, Listen).
 */
router.post("/visit-log", async (req, res) => {
  const {
    patientId,
    reasonForVisit,
    symptoms,
    clinicalSummary,
    notes,
    visitDate,
    startTime,
    endTime,
    visitRound,
  } = req.body || {};

  const pid = parseInt(String(patientId || "").trim(), 10);
  if (!Number.isFinite(pid) || pid <= 0) {
    return res.status(400).json({ error: "Valid patientId is required" });
  }
  const summary = String(clinicalSummary || notes || "").trim();
  if (!summary) {
    return res.status(400).json({ error: "clinicalSummary or notes is required" });
  }

  const round = Number(visitRound) === 1 ? 1 : 2;

  try {
    const result =
      round === 1
        ? await saveRound1Visit({
            patientId: pid,
            reasonForVisit: symptoms || reasonForVisit || "Clinical intake",
            clinicalSummary: summary,
            recommendedNotes: "Intake visit saved from Visit Log",
            doctorVerdict: "agree",
            visitDate,
            startTime,
            endTime,
            transcript: req.body?.transcript || null,
          })
        : await saveRound2Visit({
            patientId: pid,
            reasonForVisit: reasonForVisit || "Follow-up visit",
            symptoms,
            clinicalSummary: summary,
            patientSpoken: null,
            aiRecommendation: null,
            clinicianDisposition: "home",
            doctorVerdict: "agree",
            comments: null,
            treatmentPlan: [],
            orderedTests: [],
            visitDate,
            startTime,
            endTime,
          });
    return res.json(result);
  } catch (err) {
    console.error("visit-log error:", err);
    return res.status(500).json({ error: "Failed to save visit log", details: err.message });
  }
});

/**
 * POST /round1-visit
 * Visit 1: saves (1) intake visit → healthcare_records
 *          and (2) lighter doctor review → patient_feedback
 */
router.post("/round1-visit", async (req, res) => {
  const {
    patientId,
    doctorId,
    doctorVerdict,
    reasonForVisit,
    clinicalSummary,
    recommendedNotes,
    visitDate,
    startTime,
    endTime,
    ctasUrgencyLevel,
    riskScore,
    rating,
    comments,
    transcript,
    saveFeedback = true,
  } = req.body || {};

  const pid = parseInt(String(patientId || "").trim(), 10);
  if (!Number.isFinite(pid) || pid <= 0) {
    return res.status(400).json({ error: "Valid patientId is required" });
  }
  if (!doctorVerdict || !["agree", "partial", "disagree"].includes(doctorVerdict)) {
    return res.status(400).json({ error: "doctorVerdict must be agree, partial, or disagree" });
  }
  if (!String(clinicalSummary || "").trim()) {
    return res.status(400).json({ error: "clinicalSummary is required" });
  }
  if (
    (doctorVerdict === "partial" || doctorVerdict === "disagree") &&
    !String(recommendedNotes || "").trim()
  ) {
    return res.status(400).json({ error: "recommendedNotes is required for partial or disagree verdicts" });
  }

  const ratingNum = rating != null ? parseInt(rating, 10) : 0;
  if (saveFeedback !== false && (!Number.isFinite(ratingNum) || ratingNum < 1 || ratingNum > 5)) {
    return res.status(400).json({ error: "rating must be between 1 and 5" });
  }

  try {
    const visit = await saveRound1Visit({
      patientId: pid,
      doctorVerdict,
      reasonForVisit,
      clinicalSummary,
      recommendedNotes,
      visitDate,
      startTime,
      endTime,
      ctasUrgencyLevel: ctasUrgencyLevel != null ? parseInt(ctasUrgencyLevel, 10) : null,
      riskScore: riskScore != null ? parseInt(riskScore, 10) : null,
      transcript: transcript || null,
    });

    let feedback = null;
    if (saveFeedback !== false) {
      const agreeWithAi =
        doctorVerdict === "agree" ? "yes" : doctorVerdict === "partial" ? "partial" : "no";
      try {
        feedback = await saveTriageReview({
          patientId: pid,
          doctorId,
          aiDisposition: "intake",
          aiRecommendation: clinicalSummary,
          clinicianDisposition: "intake",
          agreeWithAi,
          rating: ratingNum,
          comments: comments || recommendedNotes || null,
          transcript: transcript || null,
          healthcareRecordId: visit?.recordId || null,
        });
      } catch (feedbackErr) {
        console.error("round1-visit feedback save error:", feedbackErr);
        return res.status(500).json({
          error: "Visit saved, but failed to save Visit 1 doctor feedback",
          details: feedbackErr.message,
          visit,
        });
      }
    }

    return res.json({
      ok: true,
      visit,
      feedback,
      store: {
        visit: visit?.store || "healthcare_records",
        feedback: feedback?.store || null,
      },
    });
  } catch (err) {
    console.error("round1-visit error:", err);
    return res.status(500).json({ error: "Failed to save Visit 1", details: err.message });
  }
});

/**
 * POST /reasoning-agent
 * Reasoning agent: structured case + interview → disposition + clinical justification.
 * Clinician-only — not shown to the patient.
 * Body: { patientId, transcript, reasonForVisit?, clinicalSummary?, interviewRecommendation? }
 */
router.post("/reasoning-agent", async (req, res) => {
  const {
    patientId,
    transcript,
    reasonForVisit,
    clinicalSummary,
    interviewRecommendation,
    aiRecommendation,
  } = req.body || {};

  const pid = parseInt(String(patientId || "").trim(), 10);
  if (!Number.isFinite(pid) || pid <= 0) {
    return res.status(400).json({ error: "Valid patientId is required" });
  }
  if (!(transcript || "").trim()) {
    return res.status(400).json({ error: "transcript is required" });
  }

  try {
    const result = await runReasoningAgent({
      patientId: pid,
      transcript: transcript.trim(),
      reasonForVisit: reasonForVisit || null,
      clinicalSummary: clinicalSummary || null,
      interviewRecommendation: interviewRecommendation || aiRecommendation || null,
    });
    return res.json(result);
  } catch (err) {
    console.error("reasoning-agent error:", err);
    return res.status(500).json({
      error: "Reasoning agent failed",
      details: err.message,
    });
  }
});

/**
 * POST /clinical-interview/summary
 * Body: { transcript: string }
 * Returns: { summary: string } — AI summary for EMR / visit observations.
 */
router.post("/clinical-interview/summary", async (req, res) => {
  const apiKey = (process.env.OPENAI_API_KEY || "").trim();
  if (!apiKey) {
    return res.status(500).json({
      error: "Missing OPENAI_API_KEY in environment variables",
    });
  }
  const transcript = (req.body?.transcript || "").trim();
  if (!transcript) {
    return res.status(400).json({ error: "transcript is required" });
  }
  try {
    const hfRes = await axios.post(
      "https://api.openai.com/v1/chat/completions",
      {
        model: "gpt-4o-mini",
        messages: [
          {
            role: "system",
            content:
              "You write concise clinical visit summaries for the patient chart. Given a transcript of a Visit 1 or Visit 2 clinical interview, produce a professional summary suitable for EMR / visit observations. Use short sections: Chief concerns / History, Key points discussed, Assessment (if inferable), and Plan or follow-up (if inferable). Use neutral clinical language. If the transcript is empty or nonsensical, say so briefly.",
          },
          {
            role: "user",
            content: transcript.slice(0, 120000),
          },
        ],
        max_tokens: 1500,
        temperature: 0.25,
      },
      {
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
        },
        timeout: 120000,
        validateStatus: () => true,
      }
    );
    if (hfRes.status < 200 || hfRes.status >= 300) {
      const errText =
        typeof hfRes.data === "string"
          ? hfRes.data
          : JSON.stringify(hfRes.data || {});
      console.error("OpenAI summary error:", hfRes.status, errText);
      return res.status(502).json({
        error: "Failed to generate summary",
        details: errText,
      });
    }
    const summary = hfRes.data?.choices?.[0]?.message?.content?.trim();
    if (!summary) {
      return res.status(500).json({ error: "No summary in model response" });
    }
    return res.json({ summary });
  } catch (err) {
    console.error("clinical-interview/summary:", err.message);
    return res.status(500).json({
      error: "Summary request failed",
      details: err.message,
    });
  }
});

/**
 * POST /extract-order
 * Extracts order fields from transcript using LLM.
 * Body: { transcript: string, formType: "prescription"|"bloodTest", exclude?: string[] }
 * Returns: { orders: [{ values }] }
 */
router.post("/extract-order", async (req, res) => {
  const { transcript, formType, exclude } = req.body || {};

  if (!formType) {
    return res.status(400).json({ error: "formType is required (prescription|bloodTest)" });
  }

  if (!ORDER_FORM_TYPES.includes(formType)) {
    return res.status(400).json({ error: `formType must be one of: ${ORDER_FORM_TYPES.join(", ")}` });
  }

  if (!transcript || !transcript.trim()) {
    return res.json({ orders: [] });
  }

  try {
    const medicines = Array.isArray(exclude) ? exclude.filter((m) => typeof m === "string").slice(0, 20) : [];
    const result = await extractOrderWithLLM(transcript, formType, medicines);
    return res.json(result);
  } catch (err) {
    console.error("extract-order error:", err.message);
    const code = err?.message || "";
    if (code.includes("OPENAI_API_KEY")) {
      return res.status(500).json({
        error: "LLM service not configured (missing OPENAI_API_KEY)",
        details: err.message,
      });
    }
    return res.status(500).json({
      error: "Order extraction failed",
      details: err.message,
    });
  }
});

module.exports = router;