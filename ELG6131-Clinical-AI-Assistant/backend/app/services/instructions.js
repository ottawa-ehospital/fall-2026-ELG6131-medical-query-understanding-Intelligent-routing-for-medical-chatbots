const fs = require("fs");
const path = require("path");
const { fetchChartContext, chartContextToPromptBlock } = require("./chartContext");

const PROMPTS_DIR = path.join(__dirname, "../../prompts");

function readBaseInstructions(mode, visitRound) {
  const normalizedMode = (mode || "patient").toLowerCase();
  if (normalizedMode === "patient" && Number(visitRound) === 1) {
    const round1File = path.join(PROMPTS_DIR, "patient_instructions_round1.txt");
    if (fs.existsSync(round1File)) {
      return fs.readFileSync(round1File, "utf8").trim();
    }
  }
  const file = path.join(PROMPTS_DIR, `${normalizedMode}_instructions.txt`);
  return fs.readFileSync(file, "utf8").trim();
}

const ROUND1_PATIENT_APPENDIX = `
VISIT ROUND: 1 — INITIAL VISIT / TRIAGE (reminder)
- Today's visit is a NEW presentation. The scheduling reason and the patient's words define the agenda.
- Historical triage rows or old results in the EHR are NOT today's visit reason — do not open with them.
`.trim();

const ROUND2_PATIENT_APPENDIX = `
VISIT ROUND: 2 — FOLLOW-UP VISIT
- The patient is returning to review prior care, symptoms since last visit, and any new test results in the chart.
- Reference prior triage and results when present; avoid redundant questions already answered in the chart.
`.trim();

/**
 * Build full realtime instructions, optionally with EHR chart context (patient mode).
 */
async function buildInstructions(mode, patientId, options = {}) {
  const normalizedMode = (mode || "patient").toLowerCase();
  const visitRound = normalizedMode === "patient" && Number(options.visitRound) === 1 ? 1 : 2;
  let instructions = readBaseInstructions(normalizedMode, visitRound);

  const reasonForVisit = (options.reasonForVisit || "").trim();
  if (normalizedMode === "patient" && reasonForVisit) {
    instructions += `\n\nTODAY'S REASON FOR VISIT (from scheduling): ${reasonForVisit}`;
  }

  if (normalizedMode === "patient") {
    instructions += `\n\n${visitRound === 1 ? ROUND1_PATIENT_APPENDIX : ROUND2_PATIENT_APPENDIX}`;
  }

  if (normalizedMode === "patient" && patientId) {
    try {
      const chart = await fetchChartContext(patientId);
      if (chart) {
        instructions += chartContextToPromptBlock(chart, { visitRound });
      } else {
        instructions +=
          visitRound === 1
            ? "\n\nNOTE: No EHR chart was found for the provided patient ID. Conduct a full initial intake."
            : "\n\nNOTE: No EHR chart was found for the provided patient ID. Conduct a fuller intake, but still end with a clear recommendation in plain language.";
      }
    } catch (err) {
      console.error("Chart context load failed:", err);
      instructions +=
        visitRound === 1
          ? "\n\nNOTE: EHR chart could not be loaded. Conduct a full initial intake."
          : "\n\nNOTE: EHR chart could not be loaded (database error). Conduct a fuller intake, but still end with a clear recommendation in plain language.";
    }
  }

  return instructions;
}

module.exports = { buildInstructions, readBaseInstructions };
