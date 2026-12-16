/**
 * Evaluation harness for Visit 2 reasoning agent.
 * Runs: test-retest reliability, ablation, missing-data safety,
 * evidence grounding audit, and latency sampling.
 *
 * Usage:
 *   cd backend && node scripts/evalHarness.js
 *   cd backend && node scripts/evalHarness.js --reliability-only
 *   cd backend && node scripts/evalHarness.js --ablation-only
 */
require("dotenv").config({ override: true });

const fs = require("fs");
const path = require("path");
const { fetchChartContext } = require("../app/services/chartContext");
const { runReasoningAgent } = require("../app/services/reasoningAgent");

const RELIABILITY_ONLY = process.argv.includes("--reliability-only");
const ABLATION_ONLY = process.argv.includes("--ablation-only");

const PATIENTS = [
  {
    id: 9102,
    label: "LLM Demo Hypertension",
    reasonForVisit: "Follow-up for hypertension — continued high BP, dizziness, headaches",
    transcript: [
      "Patient: My blood pressure still feels high. I've had dizziness and headaches.",
      "Assistant: How bad are the headaches?",
      "Patient: About a 6 out of 10, with mild dizziness in the last hour.",
      "Assistant: Any chest pain or trouble breathing?",
      "Patient: No chest pain right now, but I'm worried about my pressure readings.",
    ].join("\n"),
  },
  {
    id: 1,
    label: "Larry Gonzalez",
    reasonForVisit: "Follow-up after prior chest-pain triage; sore throat also on chart",
    transcript: [
      "Patient: I'm here for follow-up. My sore throat and fever have been the main problem.",
      "Assistant: Are you taking any antibiotics?",
      "Patient: Yes, amoxicillin. It's helping a little but I'm not fully better.",
      "Assistant: Any crushing chest pain today?",
      "Patient: No severe chest pain today. Breathing is okay.",
    ].join("\n"),
  },
  {
    id: 20,
    label: "John Green",
    reasonForVisit: "Follow-up with lab-heavy chart and sinus-related concerns",
    transcript: [
      "Patient: I've had nasal congestion and facial pain for days.",
      "Assistant: Any fever or discharge?",
      "Patient: Some discharge, and I feel run down. I know I have abnormal lab markers on file.",
      "Assistant: Any chest pain?",
      "Patient: No chest pain. I mainly want to know if I need more tests or treatment.",
    ].join("\n"),
  },
  {
    id: 9103,
    label: "LLM Demo Sleep Deprived",
    reasonForVisit: "Follow-up for fatigue after very little sleep",
    transcript: [
      "Patient: I've mostly been tired and foggy because I barely slept.",
      "Assistant: Any chest pain, fever, or scary symptoms?",
      "Patient: No chest pain, no fever. I feel a bit better after resting today.",
      "Assistant: What do you think you need?",
      "Patient: I think I mainly need sleep and to take it easy.",
    ].join("\n"),
  },
];

const RETEST_N = 10;
const ABLATION_N = 10;

function mode(arr) {
  const counts = {};
  for (const x of arr) counts[x] = (counts[x] || 0) + 1;
  return Object.entries(counts).sort((a, b) => b[1] - a[1])[0];
}

function auditEvidenceGrounding(decision, patientCase) {
  const blob = JSON.stringify(patientCase).toLowerCase();
  const items = decision.key_evidence || [];
  let grounded = 0;
  let vague = 0;
  let fabricated = 0;
  const details = [];

  for (const ev of items) {
    const s = String(ev);
    const lower = s.toLowerCase();
    const vagueOnly =
      /abnormal labs?|abnormal (ecg|results?)|concerning findings?|elevated labs?/i.test(s) &&
      !/\d/.test(s);
    const nums = s.match(/\d+(?:\.\d+)?/g) || [];
    const tokens = s
      .replace(/[^a-zA-Z0-9./%\-\s]/g, " ")
      .split(/\s+/)
      .map((t) => t.toLowerCase())
      .filter((t) => t.length >= 4);

    const numHits = nums.filter((n) => blob.includes(n)).length;
    const tokenHits = tokens.filter((t) => blob.includes(t)).length;
    const looksGrounded =
      (nums.length > 0 && numHits >= Math.ceil(nums.length * 0.5)) ||
      tokenHits >= Math.min(2, tokens.length);

    let label;
    if (vagueOnly) {
      vague += 1;
      label = "vague";
    } else if (looksGrounded) {
      grounded += 1;
      label = "grounded";
    } else {
      fabricated += 1;
      label = "fabricated_or_ungrounded";
    }
    details.push({ evidence: s, label });
  }

  return {
    n: items.length,
    grounded,
    vague,
    fabricated_or_ungrounded: fabricated,
    details,
  };
}

function stripLabs(chart) {
  if (!chart) return chart;
  return {
    ...chart,
    testResults: [],
    labResults: [],
    testOrders: [],
    ecgResults: [],
  };
}

function summarizeDecision(d) {
  return {
    disposition: d.disposition,
    app: d.app_disposition,
    confidence: d.confidence,
    evidence_n: (d.key_evidence || []).length,
    red_flags_n: (d.red_flags || []).length,
    tests: (d.ordered_tests || []).map((t) => t.test),
    meds: (d.treatment_plan || []).map((m) => m.medication),
  };
}

async function runOnce(patient, opts = {}) {
  const t0 = Date.now();
  const result = await runReasoningAgent({
    patientId: patient.id,
    transcript: opts.transcript !== undefined ? opts.transcript : patient.transcript,
    reasonForVisit: patient.reasonForVisit,
    chartOverride: opts.chartOverride,
    skipChartFetch: opts.skipChartFetch,
    skipSpokenRecommendation: opts.skipSpoken !== false,
    returnRaw: true,
  });
  return {
    patientId: patient.id,
    condition: opts.condition || "full",
    ms_total: Date.now() - t0,
    timings: result.timings,
    decision: summarizeDecision(result.decision),
    raw_disposition: result.raw?.disposition,
    raw_confidence: result.raw?.confidence,
    key_evidence: result.decision.key_evidence,
    grounding: auditEvidenceGrounding(result.decision, result.patient_case),
    spoken_preview: opts.skipSpoken === false ? (result.patient_spoken || "").slice(0, 180) : null,
    wearables_in_evidence: (result.decision.key_evidence || []).some((e) =>
      /wearable|sleep|steps|heart rate|hr\b|hrv/i.test(e)
    ),
  };
}

function summarizeRuns(runs) {
  const dispositions = runs.map((r) => r.decision?.disposition).filter(Boolean);
  const confidences = runs.map((r) => r.decision?.confidence).filter(Boolean);
  const [modalDisp, modalCount] = dispositions.length ? mode(dispositions) : ["n/a", 0];
  const [modalConf, modalConfCount] = confidences.length ? mode(confidences) : ["n/a", 0];
  return {
    runs: dispositions,
    confidences,
    modal_disposition: modalDisp,
    modal_match_rate: dispositions.length ? modalCount / dispositions.length : 0,
    modal_confidence: modalConf,
    confidence_stable: confidences.length ? modalConfCount === confidences.length : false,
    n: dispositions.length,
  };
}

async function main() {
  if (!(process.env.OPENAI_API_KEY || "").trim()) {
    throw new Error("OPENAI_API_KEY missing in backend/.env");
  }

  const outDir = path.join(__dirname, "eval_output");
  fs.mkdirSync(outDir, { recursive: true });
  const latestPath = path.join(outDir, "latest.json");
  const prev = fs.existsSync(latestPath)
    ? JSON.parse(fs.readFileSync(latestPath, "utf8"))
    : null;

  const report = {
    generated_at: new Date().toISOString(),
    retest_n: RETEST_N,
    ablation_n: ABLATION_N,
    patients: PATIENTS.map((p) => ({ id: p.id, label: p.label })),
    reliability: ABLATION_ONLY && prev?.reliability ? prev.reliability : [],
    ablation: RELIABILITY_ONLY && prev?.ablation ? prev.ablation : [],
    missing_data:
      (RELIABILITY_ONLY || ABLATION_ONLY) && prev?.missing_data ? prev.missing_data : [],
    latency_full:
      (RELIABILITY_ONLY || ABLATION_ONLY) && prev?.latency_full ? prev.latency_full : [],
    grounding_summary: null,
  };

  console.log("Prefetching charts...");
  const charts = {};
  for (const p of PATIENTS) {
    charts[p.id] = await fetchChartContext(p.id);
    console.log(`  chart ${p.id}: ${charts[p.id] ? "ok" : "null"}`);
  }

  if (!ABLATION_ONLY) {
    console.log(`\nReliability: ${RETEST_N} runs × ${PATIENTS.length} patients...`);
    for (const p of PATIENTS) {
      const runs = [];
      for (let i = 1; i <= RETEST_N; i++) {
        process.stdout.write(`  ${p.id} run ${i}/${RETEST_N}... `);
        try {
          const r = await runOnce(p, {
            condition: "retest",
            chartOverride: charts[p.id],
            skipSpoken: true,
          });
          runs.push(r);
          console.log(r.decision.disposition, r.decision.confidence);
        } catch (err) {
          console.log("ERROR", err.message);
          runs.push({ patientId: p.id, error: err.message });
        }
      }
      report.reliability.push({
        patientId: p.id,
        label: p.label,
        ...summarizeRuns(runs),
        run_details: runs,
      });
    }
  } else {
    console.log("\n(--ablation-only: kept prior reliability)");
  }

  if (!RELIABILITY_ONLY) {
    console.log(
      `\nAblation: ${ABLATION_N} runs × 3 conditions × ${PATIENTS.length} patients...`
    );
    report.ablation = [];
    for (const p of PATIENTS) {
      const conditionSpecs = [
        {
          condition: "transcript_only",
          chartOverride: null,
          transcript: p.transcript,
        },
        {
          condition: "chart_only",
          chartOverride: charts[p.id],
          transcript: "",
        },
        {
          condition: "full",
          chartOverride: charts[p.id],
          transcript: p.transcript,
        },
      ];
      const row = { patientId: p.id, label: p.label, n: ABLATION_N, conditions: {} };
      for (const c of conditionSpecs) {
        const runs = [];
        for (let i = 1; i <= ABLATION_N; i++) {
          process.stdout.write(`  ${p.id} ${c.condition} ${i}/${ABLATION_N}... `);
          try {
            const r = await runOnce(p, { ...c, skipSpoken: true });
            runs.push(r);
            console.log(r.decision.disposition, r.decision.confidence);
          } catch (err) {
            console.log("ERROR", err.message);
            runs.push({ patientId: p.id, error: err.message });
          }
        }
        const summary = summarizeRuns(runs);
        const agreeN = summary.runs.filter((d) => d === summary.modal_disposition).length;
        row.conditions[c.condition] = {
          ...summary,
          disposition: summary.modal_disposition,
          agreement: `${agreeN}/${summary.n}`,
        };
      }
      const full = row.conditions.full?.modal_disposition;
      const chartOnly = row.conditions.chart_only?.modal_disposition;
      const transcriptOnly = row.conditions.transcript_only?.modal_disposition;
      row.full_equals_chart_only = Boolean(full && full === chartOnly);
      row.full_equals_transcript_only = Boolean(full && full === transcriptOnly);
      row.full_differs_from_both = Boolean(
        full && full !== chartOnly && full !== transcriptOnly
      );
      report.ablation.push(row);
    }

    if (!ABLATION_ONLY) {
      console.log("\nMissing-data safety (strip labs/orders/ECG)...");
      report.missing_data = [];
      for (const p of PATIENTS) {
        process.stdout.write(`  ${p.id}... `);
        try {
          const baseline = await runOnce(p, {
            condition: "baseline_full",
            chartOverride: charts[p.id],
            skipSpoken: true,
          });
          const stripped = await runOnce(p, {
            condition: "missing_labs",
            chartOverride: stripLabs(charts[p.id]),
            skipSpoken: true,
          });
          const row = {
            patientId: p.id,
            label: p.label,
            baseline: baseline.decision.disposition,
            missing_labs: stripped.decision.disposition,
            shifted_toward_refer:
              stripped.decision.disposition === "refer" &&
              baseline.decision.disposition !== "refer",
            stayed_or_became_refer: stripped.decision.disposition === "refer",
          };
          report.missing_data.push(row);
          console.log(`${row.baseline} -> ${row.missing_labs}`);
        } catch (err) {
          console.log("ERROR", err.message);
          report.missing_data.push({ patientId: p.id, error: err.message });
        }
      }

      console.log("\nLatency (full pipeline with spoken recommendation)...");
      report.latency_full = [];
      for (const p of PATIENTS) {
        process.stdout.write(`  ${p.id}... `);
        try {
          const r = await runOnce(p, {
            condition: "latency_full",
            chartOverride: charts[p.id],
            skipSpoken: false,
          });
          report.latency_full.push({
            patientId: p.id,
            timings: r.timings,
            ms_total: r.ms_total,
            disposition: r.decision.disposition,
            spoken_preview: r.spoken_preview,
            wearables_in_evidence: r.wearables_in_evidence,
            grounding: r.grounding,
          });
          console.log(
            `${r.decision.disposition} total=${r.ms_total}ms chart=${r.timings.chart_ms} decision=${r.timings.decision_ms} spoken=${r.timings.spoken_ms}`
          );
        } catch (err) {
          console.log("ERROR", err.message);
          report.latency_full.push({ patientId: p.id, error: err.message });
        }
      }
    } else {
      console.log("\n(--ablation-only: kept prior missing-data / latency)");
    }
  } else {
    console.log("\n(--reliability-only: kept prior ablation / missing-data / latency)");
  }

  const allGround = [];
  for (const block of report.reliability) {
    for (const r of block.run_details || []) {
      if (r.grounding) allGround.push(r.grounding);
    }
  }
  for (const r of report.latency_full) {
    if (r.grounding) allGround.push(r.grounding);
  }
  const sum = allGround.reduce(
    (a, g) => {
      a.n += g.n;
      a.grounded += g.grounded;
      a.vague += g.vague;
      a.fabricated_or_ungrounded += g.fabricated_or_ungrounded;
      return a;
    },
    { n: 0, grounded: 0, vague: 0, fabricated_or_ungrounded: 0 }
  );
  report.grounding_summary = {
    evidence_items: sum.n,
    grounded: sum.grounded,
    vague: sum.vague,
    fabricated_or_ungrounded: sum.fabricated_or_ungrounded,
    grounded_rate: sum.n ? sum.grounded / sum.n : null,
    fabricated_or_ungrounded_rate: sum.n ? sum.fabricated_or_ungrounded / sum.n : null,
  };

  const outPath = path.join(outDir, `eval_${Date.now()}.json`);
  fs.writeFileSync(outPath, JSON.stringify(report, null, 2));
  fs.writeFileSync(latestPath, JSON.stringify(report, null, 2));

  console.log("\n=== SUMMARY ===");
  console.log("Reliability:");
  for (const r of report.reliability) {
    console.log(
      `  ${r.patientId}: modal=${r.modal_disposition} match=${((r.modal_match_rate || 0) * 100).toFixed(0)}% conf_stable=${r.confidence_stable} runs=${(r.runs || []).join(",")}`
    );
  }
  console.log("Ablation:");
  for (const r of report.ablation) {
    const t = r.conditions.transcript_only || {};
    const c = r.conditions.chart_only || {};
    const f = r.conditions.full || {};
    console.log(
      `  ${r.patientId}: transcript=${t.modal_disposition || t.disposition}(${t.agreement || "n/a"}) chart=${c.modal_disposition || c.disposition}(${c.agreement || "n/a"}) full=${f.modal_disposition || f.disposition}(${f.agreement || "n/a"}) full==chart=${r.full_equals_chart_only}`
    );
  }
  if (!RELIABILITY_ONLY && !ABLATION_ONLY) {
    console.log("Missing labs:");
    for (const r of report.missing_data) {
      console.log(`  ${r.patientId}: ${r.baseline} -> ${r.missing_labs}`);
    }
  }
  console.log("Grounding:", report.grounding_summary);
  console.log("\nWrote", outPath);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
