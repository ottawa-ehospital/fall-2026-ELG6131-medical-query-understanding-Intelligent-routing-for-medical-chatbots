const fs = require("fs");
const path = require("path");
const axios = require("axios");

const FORMS = {
  prescription: {
    prompt: path.join(__dirname, "../../prompts/order_extraction_prescription.md"),
    subjectField: "medicine",
  },
  bloodTest: { prompt: path.join(__dirname, "../../prompts/order_extraction_lab_requisition.md") },
};

const FORM_TYPES = Object.keys(FORMS);

const ROUTE_WORDS = { Oral: /by mouth|orally|swallow/i, Nasal: /nasal|nostril|nose/i };
const CHECKBOX_FOR_TEST = [
  ["glucose", /glucose/i],
  ["lipidAssessment", /lipid|cholesterol/i],
];

const lower = (text) => String(text).toLowerCase();
const norm = (text) => ` ${lower(text).replace(/[^a-z0-9]+/g, " ").trim()} `;

// Check a change of model or prompt with scripts/evalOrderExtraction.js.
const DEFAULT_MODEL = "gpt-4.1";

function loadPrompt(formType) {
  const promptPath = FORMS[formType]?.prompt;
  if (!promptPath) {
    throw new Error(`No extraction prompt for form type: ${formType}`);
  }
  return fs.readFileSync(promptPath, "utf8").trim();
}

async function callOpenAiJson({ apiKey, system, user, maxTokens = 1200, temperature = 0.2 }) {
  const res = await axios.post(
    "https://api.openai.com/v1/chat/completions",
    {
      model: process.env.ORDER_EXTRACTION_MODEL || DEFAULT_MODEL,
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
    const errText = typeof res.data === "string" ? res.data : JSON.stringify(res.data || {});
    throw new Error(`OpenAI error (${res.status}): ${errText}`);
  }

  const content = res.data?.choices?.[0]?.message?.content?.trim();
  if (!content) throw new Error("No output from OpenAI");
  return JSON.parse(content);
}

// The quoted sentences that appear in the transcript, one per line, without repeats.
function checkedQuote(quote, transcript) {
  const found = [quote].flat(Infinity).filter((sentence) => typeof sentence === "string" && transcript.includes(norm(sentence)));
  return [...new Set(found)].join("\n");
}

// The doctor's clause that says how a medicine is taken and names no other medicine.
function routeFromDoctor(medicine, medicines, transcript) {
  const clauses = transcript
    .split("\n")
    .filter((line) => line.startsWith("Doctor:"))
    .flatMap((line) => line.slice("Doctor:".length).split(/[.!?]\s+|,\s*|\s+and\s+/).map((s) => s.trim()));
  const named = (clause) => medicines.filter((m) => lower(clause).includes(m));
  for (const [value, words] of Object.entries(ROUTE_WORDS)) {
    const clause = clauses.find((c) => words.test(c) && named(c).length === 1 && named(c)[0] === medicine);
    if (clause) return { value, quote: clause };
  }
  return null;
}

function cleanValues(raw, transcript) {
  const values = {};
  for (const [name, entry] of Object.entries(raw?.values || {})) {
    if (entry?.value == null) continue;
    const quote = checkedQuote(entry.quote, norm(transcript));
    if (quote) values[name] = { value: entry.value, quote };
    else console.warn(`Order extraction dropped ${name}: quote not found in transcript`);
  }

  if (values.route && ROUTE_WORDS[values.route.value] && !ROUTE_WORDS[values.route.value].test(values.route.quote)) {
    delete values.route;
  }
  if (values.otherTests) {
    const lines = String(values.otherTests.value)
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => {
        const box = CHECKBOX_FOR_TEST.find(([, pattern]) => pattern.test(line));
        if (box) values[box[0]] = { value: "yes", quote: values.otherTests.quote };
        return line && !box;
      });
    if (lines.length) values.otherTests.value = lines.join("\n");
    else delete values.otherTests;
  }
  return values;
}

// A prescription has one order per medicine; a requisition is a single order.
function normalizeExtraction(raw, formType, transcript, exclude) {
  const items = Array.isArray(raw?.orders) ? raw.orders : [raw];
  const orders = items.map((item) => cleanValues(item, transcript)).filter((values) => Object.keys(values).length > 0);
  const subject = FORMS[formType].subjectField;
  if (!subject) return { orders: orders.map((values) => ({ values })) };

  const seen = new Set(exclude.map((m) => lower(m).trim()));
  const kept = [];
  for (const values of orders) {
    const name = lower(values[subject]?.value ?? "").trim();
    if (!name || seen.has(name)) continue;
    seen.add(name);
    kept.push(values);
  }

  const names = kept.map((values) => lower(values[subject].value));
  for (const values of kept) {
    const route = values.route ? null : routeFromDoctor(lower(values[subject].value), names, transcript);
    if (route) values.route = route;
  }

  const transcriptText = norm(transcript);
  const position = (values) => transcriptText.indexOf(norm(values[subject].quote.split("\n")[0]));
  return { orders: kept.sort((a, b) => position(a) - position(b)).map((values) => ({ values })) };
}

/**
 * Extract order fields from transcript using LLM.
 * @param {string} transcript - Doctor-patient conversation
 * @param {string} formType - "prescription" or "bloodTest"
 * @param {string[]} [exclude] - medicines already on other prescription forms
 * @returns {Promise<{orders: {values}[]}>}
 */
async function extractOrderWithLLM(transcript, formType, exclude = []) {
  const apiKey = (process.env.OPENAI_API_KEY || "").trim();
  if (!apiKey) {
    throw new Error("Missing OPENAI_API_KEY in environment variables");
  }

  if (!transcript || !transcript.trim()) {
    return { orders: [] };
  }

  const system = loadPrompt(formType);
  const skip = exclude.length
    ? `\n\nMedicines already on other prescription forms (skip these): ${JSON.stringify(exclude)}`
    : "";
  const user = `Transcript:\n\n${transcript}${skip}\n\nExtract order data and return JSON.`;

  let parsed;
  try {
    // Room for a requisition with every test ticked, each with its quote.
    parsed = await callOpenAiJson({ apiKey, system, user, maxTokens: 8000, temperature: 0 });
  } catch (err) {
    throw new Error(
      err.message?.includes("OpenAI") ? err.message : `Order extraction failed: ${err.message}`
    );
  }

  return normalizeExtraction(parsed, formType, transcript, exclude);
}

module.exports = {
  FORM_TYPES,
  extractOrderWithLLM,
};
