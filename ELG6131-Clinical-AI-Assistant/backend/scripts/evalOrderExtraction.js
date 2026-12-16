/**
 * Accuracy check for order form Auto-fill. Each transcript goes through the real
 * extractor and the real form logic, and the filled form is compared with the
 * expected one. Calls OpenAI with the key in backend/.env.
 *
 * Usage:
 *   cd backend && node scripts/evalOrderExtraction.js
 *   cd backend && node scripts/evalOrderExtraction.js --runs=3 --model=<model id>
 */
require("dotenv").config({ override: true });

const path = require("path");
const { pathToFileURL } = require("url");
const CASES = require("./orderExtractionCases");

const option = (name) => process.argv.find((a) => a.startsWith(`--${name}=`))?.split("=")[1];
const RUNS = Number(option("runs") || 1);
if (option("model")) process.env.ORDER_EXTRACTION_MODEL = option("model");
const { extractOrderWithLLM } = require("../app/services/orderExtractor");

const PARALLEL = 4;
const formModule = (file) => import(pathToFileURL(path.join(__dirname, "../../frontend/src/orders", file)).href);

const matches = (wanted, got) =>
  wanted instanceof RegExp ? wanted.test(got) : wanted.toLowerCase() === got.toLowerCase();

async function runCase(testCase, { startDraft, applyExtraction }) {
  const { formType, transcript, exclude = [], expect, optional = [] } = testCase;
  const started = Date.now();
  let draft;
  try {
    const result = await extractOrderWithLLM(transcript, formType, exclude);
    // A prescription order can hold several medicines; score the one under test.
    const forms = result.orders.map((order) => applyExtraction(startDraft(formType, null, {}), order));
    draft = forms.find((form) => expect.medicine && matches(expect.medicine, form.values.medicine ?? "")) || forms[0] || startDraft(formType, null, {});
  } catch (err) {
    return { errors: [`FAILED: ${err.message.slice(0, 160)}`], missed: Object.keys(expect).length, right: 0, invented: 0, ms: Date.now() - started };
  }
  // Only Auto-fill adds quotes, so they mark what it put on the form.
  const filled = Object.fromEntries(Object.keys(draft.quotes).map((name) => [name, draft.values[name]]));
  const errors = [];
  let right = 0;
  let missed = 0;
  let invented = 0;
  for (const [name, wanted] of Object.entries(expect)) {
    if (!(name in filled)) {
      missed++;
      errors.push(`missed ${name}`);
    } else if (!matches(wanted, filled[name])) {
      missed++;
      errors.push(`wrong ${name}=${JSON.stringify(filled[name])}`);
    } else right++;
  }
  for (const [name, value] of Object.entries(filled)) {
    if (name in expect || optional.includes(name)) continue;
    invented++;
    errors.push(`invented ${name}=${JSON.stringify(value)}`);
  }
  return { errors, right, missed, invented, ms: Date.now() - started };
}

async function main() {
  const form = await formModule("orderDraft.js");
  const jobs = CASES.flatMap((testCase) => Array.from({ length: RUNS }, () => testCase));
  const results = new Array(jobs.length);
  let next = 0;
  const worker = async () => {
    while (next < jobs.length) {
      const i = next++;
      results[i] = await runCase(jobs[i], form);
    }
  };
  await Promise.all(Array.from({ length: PARALLEL }, worker));

  for (const testCase of CASES) {
    const mine = results.filter((_, i) => jobs[i] === testCase);
    const passed = mine.filter((r) => r.errors.length === 0).length;
    console.log(`${passed === RUNS ? "ok  " : "FAIL"} ${passed}/${RUNS} ${testCase.formType}: ${testCase.name}`);
    const counts = new Map();
    for (const error of mine.flatMap((r) => r.errors)) counts.set(error, (counts.get(error) || 0) + 1);
    for (const [error, count] of counts) console.log(`       ${count}x ${error}`);
  }

  const sum = (key) => results.reduce((total, r) => total + r[key], 0);
  const times = results.map((r) => r.ms).sort((a, b) => a - b);
  const exact = results.filter((r) => r.errors.length === 0).length;
  console.log(`\nModel: ${process.env.ORDER_EXTRACTION_MODEL || "default"}`);
  console.log(`Forms exactly right: ${exact}/${results.length}`);
  console.log(`Fields right: ${sum("right")}/${sum("right") + sum("missed")}, invented: ${sum("invented")}`);
  console.log(`Seconds per form: median ${(times[times.length >> 1] / 1000).toFixed(1)}, max ${(times[times.length - 1] / 1000).toFixed(1)}`);
  process.exitCode = exact === results.length ? 0 : 1;
}

main();
