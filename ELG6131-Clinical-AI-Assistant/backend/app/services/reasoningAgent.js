const fs = require("fs");
const path = require("path");
const axios = require("axios");
const { fetchChartContext } = require("./chartContext");
const { buildPatientCase } = require("./patientCaseAdapter");

const PROMPT_PATH = path.join(__dirname, "../../prompts/reasoning_agent_prompt.md");
const PATIENT_REC_PROMPT_PATH = path.join(
  __dirname,
  "../../prompts/patient_recommendation_prompt.md"
);

const AGENT_DISPOSITIONS = new Set(["discharge", "refer", "treat"]);
const VALID_CONFIDENCE = new Set(["high", "medium", "low"]);

/** Maps reasoning-agent labels to Doctor Review pills (home | refer | meds). */
const TO_APP_DISPOSITION = {
  discharge: "home",
  refer: "refer",
  treat: "meds",
};

/** Internal disposition tag (clinician record — not spoken to patient). */
const APP_DISPOSITION_TAG = {
  home: "HOME",
  refer: "REFER",
  meds: "MEDS",
};

const DISPOSITION_TO_TAG = {
  discharge: "HOME",
  refer: "REFER",
  treat: "MEDS",
};

function loadSystemPrompt() {
  return fs.readFileSync(PROMPT_PATH, "utf8").trim();
}

function loadPatientRecommendationPrompt() {
  return fs.readFileSync(PATIENT_REC_PROMPT_PATH, "utf8").trim();
}

const TREATMENT_ACTIONS = new Set(["start", "continue", "adjust", "stop"]);
const TEST_URGENCIES = new Set(["routine", "soon", "urgent"]);

function normalizeTreatmentPlan(raw, disposition) {
  if (disposition !== "treat") return [];
  const list = Array.isArray(raw) ? raw : [];
  return list
    .map((item) => {
      const medication = String(item?.medication || item?.name || "").trim();
      if (!medication) return null;
      const action = String(item?.action || "start").trim().toLowerCase();
      return {
        medication,
        dose: item?.dose != null && String(item.dose).trim() ? String(item.dose).trim() : null,
        frequency:
          item?.frequency != null && String(item.frequency).trim()
            ? String(item.frequency).trim()
            : null,
        duration:
          item?.duration != null && String(item.duration).trim()
            ? String(item.duration).trim()
            : null,
        route: item?.route != null && String(item.route).trim() ? String(item.route).trim() : null,
        indication:
          item?.indication != null && String(item.indication).trim()
            ? String(item.indication).trim()
            : null,
        instructions:
          item?.instructions != null && String(item.instructions).trim()
            ? String(item.instructions).trim()
            : null,
        action: TREATMENT_ACTIONS.has(action) ? action : "start",
      };
    })
    .filter(Boolean)
    .slice(0, 3);
}

function normalizeOrderedTests(raw, disposition) {
  if (disposition !== "refer") return [];
  const list = Array.isArray(raw) ? raw : [];
  return list
    .map((item) => {
      const test = String(item?.test || item?.name || "").trim();
      if (!test) return null;
      const urgency = String(item?.urgency || "soon").trim().toLowerCase();
      return {
        test,
        reason:
          item?.reason != null && String(item.reason).trim() ? String(item.reason).trim() : null,
        urgency: TEST_URGENCIES.has(urgency) ? urgency : "soon",
      };
    })
    .filter(Boolean)
    .slice(0, 5);
}

function normalizeDecision(raw) {
  const disp = String(raw?.disposition || "").trim().toLowerCase();
  if (!AGENT_DISPOSITIONS.has(disp)) {
    throw new Error(`Invalid disposition from reasoning agent: ${disp || "(empty)"}`);
  }

  return {
    disposition: disp,
    app_disposition: TO_APP_DISPOSITION[disp],
    key_evidence: (Array.isArray(raw?.key_evidence) ? raw.key_evidence : [])
      .map((s) => String(s).trim())
      .filter(Boolean)
      .slice(0, 8),
    reasoning: String(raw?.reasoning || "").trim(),
    confidence: VALID_CONFIDENCE.has(raw?.confidence) ? raw.confidence : "medium",
    red_flags: (Array.isArray(raw?.red_flags) ? raw.red_flags : [])
      .map((s) => String(s).trim())
      .filter(Boolean)
      .slice(0, 6),
    treatment_plan: normalizeTreatmentPlan(raw?.treatment_plan, disp),
    ordered_tests: normalizeOrderedTests(raw?.ordered_tests, disp),
  };
}

async function callOpenAiJson({ apiKey, system, user, maxTokens = 1200, temperature = 0.2 }) {
  const res = await axios.post(
    "https://api.openai.com/v1/chat/completions",
    {
      model: "gpt-4o-mini",
      response_format: { type: "json_object" },
      messages: [
        { role: "system", content: system },
        { role: "user", content: user },
      ],
      max_tokens: maxTokens,
      temperature,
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

  if (res.status < 200 || res.status >= 300) {
    const errText =
      typeof res.data === "string" ? res.data : JSON.stringify(res.data || {});
    throw new Error(`OpenAI error (${res.status}): ${errText}`);
  }

  const content = res.data?.choices?.[0]?.message?.content?.trim();
  if (!content) throw new Error("No output from OpenAI");
  return JSON.parse(content);
}

function extractReferTestHints(patientCase) {
  const hints = [];
  for (const o of patientCase?.followup?.pending_test_orders || []) {
    if (o.test) {
      hints.push({
        source: "pending_order",
        test: o.test,
        department: o.department || null,
        status: o.status || null,
      });
    }
  }
  for (const t of patientCase?.followup?.test_results || []) {
    const flag = String(t.flag || "").toLowerCase();
    const value = String(t.value || "").toLowerCase();
    if (
      /abnormal|borderline|high|low|pending|follow|positive|elevated/.test(flag) ||
      /pending|processing|abnormal|borderline/.test(value)
    ) {
      hints.push({
        source: "result",
        test: t.name,
        value: t.value,
        flag: t.flag || null,
      });
    }
  }
  return hints.slice(0, 8);
}

function buildPatientClosingFallback(decision, patientCase) {
  const meds = patientCase?.followup?.medications || [];
  const plan = decision.treatment_plan || [];
  const ordered = decision.ordered_tests || [];
  const orders = patientCase?.followup?.pending_test_orders || [];
  const testHints = extractReferTestHints(patientCase);
  const evidence = (decision.key_evidence || []).slice(0, 2).join(" ");
  const lead = evidence ? `${evidence} ` : "";

  if (decision.disposition === "discharge") {
    return `${lead}Based on your chart and what we discussed today, you're okay to go home — we don't need new tests or medication changes right now. Continue your usual routine, and call us or seek urgent care if symptoms worsen or you develop chest pain, trouble breathing, or other concerning symptoms. Take care.`;
  }
  if (decision.disposition === "refer") {
    const testNames = [
      ...ordered.map((o) => o.test).filter(Boolean),
      ...orders.map((o) => o.test).filter(Boolean),
      ...testHints.filter((h) => h.source === "result").map((h) => h.test),
    ]
      .filter((name, i, arr) => arr.indexOf(name) === i)
      .slice(0, 4);
    const testHint =
      testNames.length > 0
        ? `I'm ordering ${testNames.join(", ")}. The requisitions are going in today — `
        : "I'm ordering some additional blood work and follow-up tests. ";
    return `${lead}${testHint}our office will contact you about scheduling anything that needs an appointment. Once the results are back, we'll go over them together and decide the next step. If your symptoms get worse while you're waiting, seek urgent care. Thank you for your patience today.`;
  }
  if (decision.disposition === "treat") {
    if (plan.length > 0) {
      const medLines = plan
        .map((item) => {
          const bits = [item.medication, item.dose, item.frequency, item.duration]
            .filter(Boolean)
            .join(", ");
          const action =
            item.action === "continue"
              ? "continue"
              : item.action === "adjust"
                ? "adjust"
                : item.action === "stop"
                  ? "stop"
                  : "start";
          return `${action} ${bits}`;
        })
        .join("; ");
      return `${lead}I'm recommending we ${medLines}. The prescription will be sent to your pharmacy on file. Take it as directed, and call us if you have side effects or your symptoms don't improve in the next few days.`;
    }
    const medHint =
      meds.length > 0
        ? `We'll adjust your ${meds[0].name || "medication"}${meds[0].dose ? ` (${meds[0].dose})` : ""} as discussed. `
        : "I'm recommending a medication change for you. ";
    return `${lead}${medHint}The prescription will be sent to your pharmacy on file. Take it as directed, and call us if you have side effects or your symptoms don't improve in the next few days.`;
  }
  return "";
}

/**
 * Patient-facing spoken script from reasoning decision + structured case.
 */
async function buildPatientRecommendation(decision, patientCase, apiKey) {
  const tag = DISPOSITION_TO_TAG[decision.disposition] || APP_DISPOSITION_TAG[decision.app_disposition];
  const referTests =
    decision.disposition === "refer"
      ? decision.ordered_tests?.length
        ? decision.ordered_tests
        : extractReferTestHints(patientCase)
      : [];

  try {
    const system = loadPatientRecommendationPrompt();
    let user =
      "Clinical disposition and structured plan (already decided — follow these):\n" +
      JSON.stringify(
        {
          disposition: decision.disposition,
          key_evidence: decision.key_evidence,
          reasoning: decision.reasoning,
          red_flags: decision.red_flags,
          treatment_plan: decision.treatment_plan,
          ordered_tests: decision.ordered_tests,
        },
        null,
        2
      ) +
      "\n\nPatient case data:\n" +
      JSON.stringify(patientCase, null, 2);

    if (decision.disposition === "refer") {
      user +=
        "\n\nIMPORTANT — refer means ADDITIONAL TESTS/LABS/IMAGING, not a specialist visit." +
        "\nTests to mention by name (required):\n" +
        JSON.stringify(referTests, null, 2) +
        "\nDo NOT say 'specialist' or 'specialty referral' in spoken_recommendation.";
    }

    if (decision.disposition === "treat") {
      user +=
        "\n\nIMPORTANT — for treat, speak every medication in treatment_plan with dose/frequency/duration when provided." +
        "\nDo NOT invent doses that are null. Do NOT substitute a different drug list.";
    }

    user += "\n\nWrite the spoken recommendation JSON.";

    const parsed = await callOpenAiJson({ apiKey, system, user, maxTokens: 900, temperature: 0.35 });
    let spoken = String(parsed?.spoken_recommendation || "").trim();
    if (spoken && decision.disposition === "refer" && /\bspecialist\b/i.test(spoken)) {
      spoken = spoken
        .replace(/\brefer(?:ring)? you to a specialist[^.]*\./gi, "")
        .replace(/\bspecialist\b/gi, "follow-up testing")
        .replace(/\s{2,}/g, " ")
        .trim();
    }
    if (spoken) {
      return {
        patient_spoken: spoken,
        disposition_tag: parsed.disposition_tag || tag,
      };
    }
  } catch (err) {
    console.error("buildPatientRecommendation LLM:", err.message);
  }

  return {
    patient_spoken: buildPatientClosingFallback(decision, patientCase),
    disposition_tag: tag,
  };
}

/**
 * Reasoning agent: structured patient case + interview → disposition + justification.
 * Optional eval hooks:
 * - chartOverride: use this chart instead of fetching (pass null for transcript-only)
 * - skipChartFetch: if true with no chartOverride, leave chart null
 * - skipSpokenRecommendation: skip second LLM (faster for reliability/ablation runs)
 * - returnRaw: include raw model JSON before normalizeDecision
 */
async function runReasoningAgent({
  patientId,
  transcript,
  reasonForVisit,
  clinicalSummary,
  interviewRecommendation,
  chartOverride,
  skipChartFetch = false,
  skipSpokenRecommendation = false,
  returnRaw = false,
}) {
  const apiKey = (process.env.OPENAI_API_KEY || "").trim();
  if (!apiKey) {
    throw new Error("Missing OPENAI_API_KEY in environment variables");
  }

  const pid = parseInt(String(patientId || "").trim(), 10);
  const timings = { chart_ms: 0, decision_ms: 0, spoken_ms: 0 };

  let chart = null;
  if (chartOverride !== undefined) {
    chart = chartOverride;
  } else if (!skipChartFetch && Number.isFinite(pid) && pid > 0) {
    const t0 = Date.now();
    try {
      chart = await fetchChartContext(pid);
    } catch (err) {
      console.error("reasoningAgent chart load:", err.message);
    }
    timings.chart_ms = Date.now() - t0;
  }

  const patientCase = buildPatientCase({
    patientId: pid,
    chart,
    transcript,
    reasonForVisit,
    clinicalSummary,
    interviewRecommendation,
  });

  const system = loadSystemPrompt();
  const user =
    "Patient case (JSON):\n\n" +
    JSON.stringify(patientCase, null, 2) +
    "\n\nWork through the case against the decision criteria, then return ONLY a JSON object with these keys: disposition, key_evidence, reasoning, confidence, red_flags, treatment_plan, ordered_tests.";

  let parsed;
  const tDecision = Date.now();
  try {
    parsed = await callOpenAiJson({ apiKey, system, user, maxTokens: 1600 });
  } catch (err) {
    throw new Error(err.message?.includes("OpenAI") ? err.message : "Reasoning agent returned invalid JSON");
  }
  timings.decision_ms = Date.now() - tDecision;

  const decision = normalizeDecision(parsed);

  let patient_spoken;
  let disposition_tag;
  if (skipSpokenRecommendation) {
    patient_spoken = buildPatientClosingFallback(decision, patientCase);
    disposition_tag =
      DISPOSITION_TO_TAG[decision.disposition] || APP_DISPOSITION_TAG[decision.app_disposition];
  } else {
    const tSpoken = Date.now();
    ({ patient_spoken, disposition_tag } = await buildPatientRecommendation(
      decision,
      patientCase,
      apiKey
    ));
    timings.spoken_ms = Date.now() - tSpoken;
  }

  const patient_closing = String(patient_spoken || "").trim();
  const clinician_record = disposition_tag
    ? `${patient_closing}\n\nDISPOSITION: ${disposition_tag}`
    : patient_closing;

  const out = {
    decision,
    patient_closing,
    patient_spoken: patient_closing,
    clinician_record,
    patient_case: patientCase,
    timings,
  };
  if (returnRaw) out.raw = parsed;
  return out;
}

/** @deprecated Use runReasoningAgent patient_spoken */
function buildPatientClosing(decision) {
  return buildPatientClosingFallback(decision, null);
}

module.exports = {
  runReasoningAgent,
  TO_APP_DISPOSITION,
  buildPatientClosing,
  buildPatientRecommendation,
  normalizeDecision,
};
