import React, { useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { BASE_URL } from "../../constants";
import { readLoginData } from "../../loginData";
import OrdersTab, { ORDERS_TAB } from "../../orders/OrdersTab";
import SessionLockNotice from "./SessionLockNotice";
import { samePatient, sessionLock } from "../../sessionPatient";
import { canUseOrders } from "../../orders/access";
import MicButton from "../../components/MicButton";

function ClinicalResponseCard({ text }) {
  if (!text) return null;
  return (
    <div>
      {text.split("\n").map((line, i) => {
        const sec = line.match(/^\*\*(.+?)\*\*:?\s*$/);
        if (sec)
          return (
            <div
              key={i}
              style={{
                color: "#1d4ed8",
                fontWeight: 700,
                fontSize: 11,
                marginTop: 12,
                marginBottom: 3,
                textTransform: "uppercase",
                letterSpacing: "0.06em",
                borderBottom: "1px solid #dbeafe",
                paddingBottom: 3,
              }}
            >
              {sec[1]}
            </div>
          );
        if (/^[⚠]/.test(line))
          return (
            <div
              key={i}
              style={{
                background: "#fef2f2",
                border: "1px solid #fecaca",
                borderRadius: 5,
                padding: "5px 9px",
                color: "#dc2626",
                fontSize: 12,
                marginTop: 3,
              }}
            >
              {line}
            </div>
          );
        if (line.match(/^[-*•]\s+/) || line.match(/^\d+\.\s+/))
          return (
            <div
              key={i}
              style={{ display: "flex", gap: 7, padding: "2px 0", fontSize: 12, color: "#374151" }}
            >
              <span style={{ color: "#1d4ed8", fontWeight: 700 }}>&bull;</span>
              <span>{line.replace(/^[-*•]\s+/, "").replace(/^\d+\.\s+/, "")}</span>
            </div>
          );
        if (line.trim())
          return (
            <p key={i} style={{ margin: "3px 0", fontSize: 12, color: "#374151", lineHeight: 1.5 }}>
              {line}
            </p>
          );
        return null;
      })}
    </div>
  );
}

function toLocalISOString(date) {
  const offset = date.getTimezoneOffset();
  return new Date(date.getTime() - offset * 60000).toISOString().split("T")[0];
}

function toLocalTimeString(date) {
  const h = String(date.getHours()).padStart(2, "0");
  const m = String(date.getMinutes()).padStart(2, "0");
  return `${h}:${m}`;
}

const DISCARD_HIDDEN_SESSION = "Discard this session? Its transcript, summary and review will be lost.";

function buildTranscriptFromHistory(hist) {
  if (!hist || hist.length === 0) return "";
  return hist
    .filter((m) => m.who !== "system")
    .map((m) => {
      let label =
        m.who === "assistant"
          ? "AI Assistant"
          : m.speaker === "doctor"
            ? "Doctor"
            : m.speaker === "patient"
              ? "Patient"
              : "You";
      return label + ": " + m.text;
    })
    .join("\n\n");
}

function parseAiDisposition(text) {
  if (!text) return null;
  const lower = text.toLowerCase();

  // Legacy structured line if model still outputs it (not prompted, but parseable)
  const structured = text.match(/DISPOSITION:\s*(HOME|MEDS?|REFER)/i);
  if (structured) {
    const d = structured[1].toUpperCase();
    if (d === "HOME") return "home";
    if (d.startsWith("MED")) return "meds";
    if (d === "REFER") return "refer";
  }

  // Further testing — check before home/meds (more specific phrases first)
  if (
    /further test|additional test|more test|order (some |more )?test|need(s)? (more |additional )?workup|run (some )?more|repeat (the )?test|specialist|refer you for|before we decide/.test(
      lower
    )
  ) {
    return "refer";
  }

  // Medications
  if (
    /prescri|start (you )?on (a |the )?med|adjust (your )?med|change (your )?med|medication (would|may|might)|new prescription|increase (your )?dose|blood pressure med/.test(
      lower
    )
  ) {
    return "meds";
  }

  // Discharge / go home — explicit or clear equivalent
  if (
    /go home|head home|send you home|discharge|all set to (go )?home|okay to go home|fine to go home|you can leave|don't need (to stay|anything more) today|no new (test|medication)|no further (test|care) needed today|you're in good shape/.test(
      lower
    )
  ) {
    return "home";
  }

  // Vague "hold off" without meds/tests often means discharge — only if not referring to meds change
  if (
    /hold off on (any )?new (medication|test)|keep (your )?current plan (the )?same|nothing more (we need to do )?today/.test(
      lower
    ) &&
    !/prescri|adjust (your )?med|start (you )?on/.test(lower)
  ) {
    return "home";
  }

  const upper = text.toUpperCase();
  if (/\bREFER\b/.test(upper)) return "refer";
  if (/\bMEDS?\b/.test(upper) || /\bMEDICATION/.test(upper)) return "meds";
  if (/\bHOME\b/.test(upper)) return "home";

  return null;
}

const DISPOSITIONS = [
  { key: "home", label: "Discharge", desc: "Send home — okay to discharge with self-care" },
  { key: "refer", label: "Further testing", desc: "Refer for additional tests or workup" },
  { key: "meds", label: "Prescribe meds", desc: "Medication management is the next step" },
];

const CONFIDENCE_STYLES = {
  high: { bg: "#f0fdf4", color: "#16a34a", border: "#bbf7d0" },
  medium: { bg: "#fffbeb", color: "#d97706", border: "#fde68a" },
  low: { bg: "#fef2f2", color: "#dc2626", border: "#fecaca" },
};

const REASONING_DISPOSITION_LABELS = {
  discharge: "Discharge",
  refer: "Further testing",
  treat: "Prescribe meds",
};

function firstSentences(text, maxSentences = 2) {
  if (!text) return "";
  const trimmed = String(text).trim();
  const parts = trimmed.match(/[^.!?]+[.!?]+(?:\s|$)|[^.!?]+$/g);
  if (!parts?.length) return trimmed;
  return parts.slice(0, maxSentences).join(" ").trim();
}

function listPreview(items, maxItems = 2) {
  if (!items?.length) return "";
  return items.slice(0, maxItems).map((item, i) => `${i + 1}. ${String(item).trim()}`).join("\n");
}

function detectInterviewBridge(text) {
  if (!text) return false;
  const lower = text.toLowerCase();
  return (
    /pull together your plan|putting your (plan|recommendation) together|finaliz(e|ing) your (plan|recommendation)/.test(
      lower
    ) ||
    (/give me (just )?a moment|one moment while i/.test(lower) &&
      /plan|recommendation|chart/.test(lower)) ||
    /i have what i need/.test(lower)
  );
}

function ReasoningDetailModal({ open, title, onClose, children, wide = false }) {
  if (!open) return null;
  return (
    <div className="reasoning-modal-backdrop" onClick={onClose} role="presentation">
      <div
        className={"reasoning-modal" + (wide ? " reasoning-modal-wide" : "")}
        role="dialog"
        aria-modal="true"
        aria-labelledby="reasoning-modal-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="reasoning-modal-header">
          <h3 id="reasoning-modal-title" className="reasoning-modal-title">
            {title}
          </h3>
          <button type="button" className="reasoning-modal-close" onClick={onClose} aria-label="Close">
            ×
          </button>
        </div>
        <div className="reasoning-modal-body">{children}</div>
      </div>
    </div>
  );
}

function isHighlightStatus(status) {
  if (!status) return false;
  const s = String(status).toLowerCase();
  return /abnormal|borderline|high|low|critical|pending|positive|follow|urgent/.test(s);
}

function ChartDetailSection({ title, children, emptyText = "None documented" }) {
  const hasContent = React.Children.count(children) > 0;
  return (
    <section className="chart-detail-section">
      <div className="chart-detail-section-title">{title}</div>
      {hasContent ? <div className="chart-detail-section-body">{children}</div> : (
        <p className="chart-detail-empty">{emptyText}</p>
      )}
    </section>
  );
}

function ChartDetailItem({ children, highlight = false }) {
  return <div className={"chart-detail-item" + (highlight ? " chart-detail-item-flag" : "")}>{children}</div>;
}

function ChartDetailContent({ chart }) {
  if (!chart) return <p className="chart-detail-empty">No chart loaded.</p>;

  const demo = chart.demographics || {};
  const demoParts = [
    demo.age != null && `Age ${demo.age}`,
    demo.gender,
    demo.dateOfBirth && `DOB ${demo.dateOfBirth}`,
    demo.bloodGroup && `Blood type ${demo.bloodGroup}`,
    demo.weightKg != null && `${demo.weightKg} kg`,
    demo.heightCm != null && `${demo.heightCm} cm`,
  ].filter(Boolean);

  return (
    <>
      <p className="reasoning-modal-lead">
        <strong>{chart.displayName || "Unknown patient"}</strong>
        {chart.patientId != null ? ` · ID ${chart.patientId}` : ""}
        {chart.dataSource ? ` · ${chart.dataSource}` : ""}
      </p>

      <ChartDetailSection title="Demographics">
        {demoParts.length > 0 && <ChartDetailItem>{demoParts.join(" · ")}</ChartDetailItem>}
      </ChartDetailSection>

      <ChartDetailSection title="Prior triage / acute visit">
        {(chart.priorTriage || []).map((t, i) => (
          <ChartDetailItem key={i}>
            <div style={{ fontWeight: 600, marginBottom: 6 }}>
              {[t.date, t.status, t.queue, t.urgencyLevel != null ? `CTAS ${t.urgencyLevel}` : null]
                .filter(Boolean)
                .join(" · ")}
            </div>
            {t.symptoms && (
              <div style={{ marginBottom: 4 }}>
                <span className="chart-detail-muted">Symptoms:</span> {t.symptoms}
              </div>
            )}
            {t.visitReason && !t.symptoms && (
              <div style={{ marginBottom: 4 }}>
                <span className="chart-detail-muted">Visit reason:</span> {t.visitReason}
              </div>
            )}
            {!t.symptoms && !t.visitReason && (
              <div style={{ marginBottom: 4 }}>
                <span className="chart-detail-muted">Symptoms:</span> Not documented on this visit
              </div>
            )}
            {t.clinicalSummary && (
              <div style={{ marginBottom: 4 }}>
                <span className="chart-detail-muted">Summary:</span>
                <pre
                  style={{
                    margin: "4px 0 0",
                    whiteSpace: "pre-wrap",
                    fontFamily: "inherit",
                    fontSize: "inherit",
                    lineHeight: 1.45,
                  }}
                >
                  {t.clinicalSummary}
                </pre>
              </div>
            )}
            {t.recommendedAction && t.recommendedAction !== t.clinicalSummary && (
              <div style={{ marginBottom: 2 }}>
                <span className="chart-detail-muted">Plan:</span>
                <pre
                  style={{
                    margin: "4px 0 0",
                    whiteSpace: "pre-wrap",
                    fontFamily: "inherit",
                    fontSize: "inherit",
                    lineHeight: 1.45,
                  }}
                >
                  {t.recommendedAction}
                </pre>
              </div>
            )}
          </ChartDetailItem>
        ))}
      </ChartDetailSection>

      <ChartDetailSection title="Diagnoses">
        {(chart.diagnoses || []).map((d, i) => (
          <ChartDetailItem key={i}>
            {[d.code, d.description, d.date].filter(Boolean).join(" · ")}
          </ChartDetailItem>
        ))}
      </ChartDetailSection>

      <ChartDetailSection title="Allergies">
        {(chart.allergies || []).map((a, i) => (
          <ChartDetailItem key={i} highlight={isHighlightStatus(a.severity)}>
            {a.name}
            {a.severity ? ` (${a.severity})` : ""}
            {a.status ? ` — ${a.status}` : ""}
          </ChartDetailItem>
        ))}
      </ChartDetailSection>

      <ChartDetailSection title="Medications">
        {(chart.prescriptions || []).map((rx, i) => (
          <ChartDetailItem key={i}>
            {[rx.description, rx.dose, rx.frequency, rx.route, rx.status].filter(Boolean).join(" · ")}
          </ChartDetailItem>
        ))}
      </ChartDetailSection>

      <ChartDetailSection title="Medical history">
        {(chart.medicalHistory || []).map((h, i) => (
          <ChartDetailItem key={i}>
            {[h.description, h.treatment, h.status].filter(Boolean).join(" · ")}
            {h.notes && (
              <>
                <br />
                <span className="chart-detail-muted">{h.notes}</span>
              </>
            )}
          </ChartDetailItem>
        ))}
      </ChartDetailSection>

      <ChartDetailSection title="Test results">
        {(chart.testResults || []).map((t, i) => (
          <ChartDetailItem key={i} highlight={isHighlightStatus(t.status)}>
            {[t.category, t.testName || t.testType, t.result, t.status, t.date].filter(Boolean).join(" · ")}
            {t.details && (
              <>
                <br />
                <span className="chart-detail-muted">{t.details}</span>
              </>
            )}
            {t.comments && (
              <>
                <br />
                <span className="chart-detail-muted">{t.comments}</span>
              </>
            )}
          </ChartDetailItem>
        ))}
      </ChartDetailSection>

      <ChartDetailSection title="Test orders">
        {(chart.testOrders || []).map((o, i) => (
          <ChartDetailItem key={i} highlight={isHighlightStatus(o.status) || isHighlightStatus(o.priority)}>
            {[o.testType, o.department, o.priority, o.status, o.date].filter(Boolean).join(" · ")}
            {o.clinicalInfo && (
              <>
                <br />
                <span className="chart-detail-muted">{o.clinicalInfo}</span>
              </>
            )}
          </ChartDetailItem>
        ))}
      </ChartDetailSection>

      <ChartDetailSection title="Clinic vitals">
        {(chart.vitals || [])
          .filter(
            (v) =>
              v.bloodPressure || v.heartRate != null || v.temperature != null || v.respiratoryRate != null
          )
          .map((v, i) => (
            <ChartDetailItem key={i}>
              {[
                v.date,
                v.bloodPressure && `BP ${v.bloodPressure}`,
                v.heartRate != null && `HR ${v.heartRate}`,
                v.temperature != null && `Temp ${v.temperature}`,
                v.respiratoryRate != null && `RR ${v.respiratoryRate}`,
              ]
                .filter(Boolean)
                .join(" · ")}
              {v.notes && (
                <>
                  <br />
                  <span className="chart-detail-muted">{v.notes}</span>
                </>
              )}
            </ChartDetailItem>
          ))}
      </ChartDetailSection>

      <ChartDetailSection title="Wearable vitals">
        {(chart.wearableVitals || []).map((r, i) => (
          <ChartDetailItem key={i}>
            {[
              r.date,
              r.heartRate != null && `HR ${r.heartRate}`,
              r.steps != null && `steps ${r.steps}`,
              r.sleepHours != null && `sleep ${r.sleepHours}h`,
              r.calories != null && `${r.calories} kcal`,
              r.restingHeartRate != null && `resting HR ${r.restingHeartRate}`,
            ]
              .filter(Boolean)
              .join(" · ")}
          </ChartDetailItem>
        ))}
      </ChartDetailSection>

      <ChartDetailSection title="Wearable workouts">
        {(chart.wearableWorkouts || []).map((w, i) => (
          <ChartDetailItem key={i}>
            {[
              w.date,
              w.type,
              w.durationMinutes != null && `${w.durationMinutes} min`,
              w.distanceKm != null && `${w.distanceKm} km`,
              w.calories != null && `${w.calories} kcal`,
              w.avgHeartRate != null && `avg HR ${w.avgHeartRate}`,
            ]
              .filter(Boolean)
              .join(" · ")}
            {w.device && (
              <>
                <br />
                <span className="chart-detail-muted">Device: {w.device}</span>
              </>
            )}
          </ChartDetailItem>
        ))}
      </ChartDetailSection>

      <ChartDetailSection title="ECG">
        {(chart.ecgResults || []).map((e, i) => (
          <ChartDetailItem key={i} highlight={isHighlightStatus(e.result)}>
            {[e.date, e.result].filter(Boolean).join(" · ")}
            {e.comments && (
              <>
                <br />
                <span className="chart-detail-muted">{e.comments}</span>
              </>
            )}
          </ChartDetailItem>
        ))}
      </ChartDetailSection>

      <ChartDetailSection title="Family history">
        {(chart.familyHistory || []).map((f, i) => (
          <ChartDetailItem key={i}>
            {[f.relation, f.condition, f.notes].filter(Boolean).join(" · ")}
          </ChartDetailItem>
        ))}
      </ChartDetailSection>

      <ChartDetailSection title="Surgical history">
        {(chart.surgicalHistory || []).map((s, i) => (
          <ChartDetailItem key={i}>
            {[s.type, s.date, s.recoveryStatus, s.hospital].filter(Boolean).join(" · ")}
            {s.notes && (
              <>
                <br />
                <span className="chart-detail-muted">{s.notes}</span>
              </>
            )}
          </ChartDetailItem>
        ))}
      </ChartDetailSection>

      <ChartDetailSection title="Recent visits">
        {(chart.recentVisits || []).map((v, i) => (
          <ChartDetailItem key={i}>
            {[v.date, v.reason].filter(Boolean).join(" · ") || "Visit"}
            {v.observations && (
              <>
                <br />
                <span className="chart-detail-muted">{v.observations}</span>
              </>
            )}
          </ChartDetailItem>
        ))}
      </ChartDetailSection>

      <p className="reasoning-modal-footnote">
        This is the same structured chart snapshot injected into the voice interview and reasoning agent.
      </p>
    </>
  );
}

function ViewFullChartButton({ onClick, disabled = false, className = "" }) {
  return (
    <button
      type="button"
      className={"chart-view-full-btn" + (className ? " " + className : "")}
      onClick={onClick}
      disabled={disabled}
    >
      View full chart
    </button>
  );
}

function ReasoningCard({ title, blurb, onReadMore, showReadMore = false, tone = "default" }) {
  return (
    <div
      className={
        "reasoning-card" +
        (tone === "alert" ? " reasoning-card-alert" : "") +
        (tone === "ok" ? " reasoning-card-ok" : "")
      }
    >
      <div className="reasoning-card-title">{title}</div>
      <p className="reasoning-card-blurb">{blurb}</p>
      {showReadMore && (
        <button type="button" className="reasoning-card-more" onClick={onReadMore}>
          Read more
        </button>
      )}
    </div>
  );
}

function ReasoningAgentPanel({ decision, loading, error }) {
  const [modal, setModal] = useState(null);

  if (loading) {
    return (
      <div className="reasoning-panel-wrap">
        <div className="form-hint">Reasoning agent: analyzing case and interview…</div>
      </div>
    );
  }
  if (error) {
    return (
      <div className="reasoning-panel-wrap">
        <div className="chart-snapshot-error" style={{ fontSize: 12 }}>
          {error}
        </div>
      </div>
    );
  }
  if (!decision) return null;

  const evidence = decision.key_evidence || [];
  const flags = decision.red_flags || [];
  const treatmentPlan = decision.treatment_plan || [];
  const orderedTests = decision.ordered_tests || [];
  const summaryBlurb = firstSentences(decision.reasoning, 2) || "No summary available.";
  const evidenceBlurb = evidence.length
    ? listPreview(evidence, 2)
    : "No key evidence listed.";
  const flagsBlurb = flags.length ? listPreview(flags, 2) : "None identified.";

  const planLines =
    treatmentPlan.length > 0
      ? treatmentPlan.map((item) => {
          const bits = [item.medication, item.dose, item.frequency, item.duration]
            .filter(Boolean)
            .join(" · ");
          const action = item.action && item.action !== "start" ? `${item.action}: ` : "";
          return action + bits;
        })
      : orderedTests.length > 0
        ? orderedTests.map((item) => {
            const bits = [item.test, item.urgency].filter(Boolean).join(" · ");
            return item.reason ? `${bits} — ${item.reason}` : bits;
          })
        : [];
  const planTitle =
    treatmentPlan.length > 0
      ? "Medication plan"
      : orderedTests.length > 0
        ? "Tests to order"
        : "Next-step plan";
  const planBlurb =
    planLines.length > 0
      ? listPreview(planLines, 2)
      : decision.disposition === "discharge"
        ? "No new meds or tests — discharge plan."
        : "No structured plan returned.";

  const summaryHasMore =
    !!decision.reasoning && decision.reasoning.trim() !== summaryBlurb.trim();

  const dispositionLabel =
    REASONING_DISPOSITION_LABELS[decision.disposition] || decision.disposition || "—";

  return (
    <div className="reasoning-panel-wrap">
      <ReasoningDetailModal open={!!modal} title={modal?.title} onClose={() => setModal(null)}>
        {modal?.content}
      </ReasoningDetailModal>

      <div className="reasoning-panel-head">
        <span className="form-label" style={{ margin: 0, color: "#5b21b6" }}>
          Reasoning agent
        </span>
        <div className="reasoning-panel-badges">
          {decision.disposition && (
            <span
              className={
                "review-disposition-pill review-disposition-" + (decision.app_disposition || "refer")
              }
            >
              {dispositionLabel}
            </span>
          )}
          {decision.confidence && (
            <span
              className="ai-rationale-confidence"
              style={CONFIDENCE_STYLES[decision.confidence] || CONFIDENCE_STYLES.medium}
            >
              {decision.confidence} confidence
            </span>
          )}
        </div>
      </div>
      <div className="reasoning-cards">
        <ReasoningCard
          title="Clinical summary"
          blurb={summaryBlurb}
          showReadMore={summaryHasMore || evidence.length > 0 || flags.length > 0 || planLines.length > 0}
          onReadMore={() =>
            setModal({
              title: "Clinical summary — full reasoning",
              content: (
                <>
                  <p className="reasoning-modal-lead">
                    Recommended plan: <strong>{dispositionLabel}</strong>
                    {decision.confidence ? ` · ${decision.confidence} confidence` : ""}
                  </p>
                  <p className="reasoning-card-paragraph">{decision.reasoning}</p>
                  {treatmentPlan.length > 0 && (
                    <>
                      <div className="reasoning-modal-section-label">Medication plan</div>
                      <ul className="ai-rationale-sublist">
                        {treatmentPlan.map((item, i) => (
                          <li key={i}>
                            {[item.action, item.medication, item.dose, item.frequency, item.duration]
                              .filter(Boolean)
                              .join(" · ")}
                            {item.indication ? ` — ${item.indication}` : ""}
                          </li>
                        ))}
                      </ul>
                    </>
                  )}
                  {orderedTests.length > 0 && (
                    <>
                      <div className="reasoning-modal-section-label">Tests to order</div>
                      <ul className="ai-rationale-sublist">
                        {orderedTests.map((item, i) => (
                          <li key={i}>
                            {[item.test, item.urgency].filter(Boolean).join(" · ")}
                            {item.reason ? ` — ${item.reason}` : ""}
                          </li>
                        ))}
                      </ul>
                    </>
                  )}
                  {evidence.length > 0 && (
                    <>
                      <div className="reasoning-modal-section-label">Supporting evidence</div>
                      <ul className="ai-rationale-sublist">
                        {evidence.map((item, i) => (
                          <li key={i}>{item}</li>
                        ))}
                      </ul>
                    </>
                  )}
                  {flags.length > 0 && (
                    <>
                      <div className="reasoning-modal-section-label">Red flags considered</div>
                      <ul className="ai-rationale-sublist ai-rationale-uncertainties">
                        {flags.map((flag, i) => (
                          <li key={i}>{flag}</li>
                        ))}
                      </ul>
                    </>
                  )}
                </>
              ),
            })
          }
        />
        <ReasoningCard
          title={planTitle}
          blurb={planBlurb}
          tone={planLines.length ? "ok" : "default"}
          showReadMore={planLines.length > 0}
          onReadMore={() =>
            setModal({
              title: planTitle + " — details",
              content: (
                <>
                  <p className="reasoning-modal-lead">
                    Structured next steps for the <strong>{dispositionLabel}</strong> disposition.
                    These drive the patient-facing recommendation.
                  </p>
                  <ul className="ai-rationale-sublist reasoning-modal-list">
                    {treatmentPlan.map((item, i) => (
                      <li key={"med-" + i}>
                        <strong>
                          {[item.action, item.medication].filter(Boolean).join(": ")}
                        </strong>
                        {[item.dose, item.frequency, item.duration, item.route]
                          .filter(Boolean)
                          .join(" · ")
                          ? ` — ${[item.dose, item.frequency, item.duration, item.route]
                              .filter(Boolean)
                              .join(" · ")}`
                          : ""}
                        {item.indication ? (
                          <div className="form-hint" style={{ marginTop: 4 }}>
                            {item.indication}
                          </div>
                        ) : null}
                        {item.instructions ? (
                          <div className="form-hint">{item.instructions}</div>
                        ) : null}
                      </li>
                    ))}
                    {orderedTests.map((item, i) => (
                      <li key={"test-" + i}>
                        <strong>{item.test}</strong>
                        {item.urgency ? ` · ${item.urgency}` : ""}
                        {item.reason ? (
                          <div className="form-hint" style={{ marginTop: 4 }}>
                            {item.reason}
                          </div>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                </>
              ),
            })
          }
        />
        <ReasoningCard
          title="Key evidence"
          blurb={evidenceBlurb}
          showReadMore={evidence.length > 0}
          onReadMore={() =>
            setModal({
              title: "Key evidence — detailed review",
              content: (
                <>
                  <p className="reasoning-modal-lead">
                    These chart and interview findings most strongly supported the{" "}
                    <strong>{dispositionLabel}</strong> recommendation.
                  </p>
                  <ul className="ai-rationale-sublist reasoning-modal-list">
                    {evidence.map((item, i) => (
                      <li key={i}>{item}</li>
                    ))}
                  </ul>
                </>
              ),
            })
          }
        />
        <ReasoningCard
          title="Red flags"
          blurb={flagsBlurb}
          tone={flags.length ? "alert" : "ok"}
          showReadMore={flags.length > 0}
          onReadMore={() =>
            setModal({
              title: "Red flags — safety review",
              content: (
                <>
                  <p className="reasoning-modal-lead">
                    Review these before agreeing with discharge. Unaddressed red flags argue for
                    further testing or treatment.
                  </p>
                  <ul className="ai-rationale-sublist ai-rationale-uncertainties reasoning-modal-list">
                    {flags.map((flag, i) => (
                      <li key={i}>{flag}</li>
                    ))}
                  </ul>
                </>
              ),
            })
          }
        />
      </div>
    </div>
  );
}

const MODES = [
  {
    key: "patient",
    label: "Patient Interview",
    desc: "AI conducts structured patient intake",
    color: "#7c3aed",
    lightBg: "#f5f3ff",
    orbGrad: "radial-gradient(circle at 30% 25%, rgba(167,139,250,0.85), rgba(124,58,237,0.5) 50%, rgba(109,40,217,0.15) 80%)",
    orbShadow: "0 0 70px rgba(124,58,237,0.35)",
  },
  {
    key: "listen",
    label: "Passive Listen",
    desc: "Transcribe doctor–patient conversation",
    color: "#0891b2",
    lightBg: "#ecfeff",
    orbGrad: "radial-gradient(circle at 30% 25%, rgba(103,232,249,0.85), rgba(8,145,178,0.5) 50%, rgba(7,89,133,0.15) 80%)",
    orbShadow: "0 0 70px rgba(8,145,178,0.35)",
  },
  {
    key: "doctor",
    label: "Doctor Diagnostic",
    desc: "AI assists clinical reasoning",
    color: "#1d4ed8",
    lightBg: "#eff6ff",
    orbGrad: "radial-gradient(circle at 30% 25%, rgba(147,197,253,0.85), rgba(29,78,216,0.5) 50%, rgba(30,58,138,0.15) 80%)",
    orbShadow: "0 0 70px rgba(29,78,216,0.35)",
  },
];

const VISIT_ROUNDS = [
  { key: 1, label: "Visit 1", desc: "Initial visit / triage" },
  { key: 2, label: "Visit 2", desc: "Follow-up / review results" },
];

const DEFAULT_REASON_BY_ROUND = {
  1: "Initial visit — chief complaint and intake",
  2: "Follow-up visit — review prior test results",
};

function parseVisitRoundFromSearchParams(searchParams) {
  const fromUrl = searchParams?.get("visitRound") || searchParams?.get("round");
  const n = parseInt(fromUrl || "1", 10);
  return n === 2 ? 2 : 1;
}

const VERDICTS = [
  { key: "agree", label: "Agree", color: "#16a34a" },
  { key: "partial", label: "Partially Agree", color: "#d97706" },
  { key: "disagree", label: "Disagree", color: "#dc2626" },
];

export default function ClinicalReasoningDashboard() {
  const [searchParams] = useSearchParams();
  const login = readLoginData();
  const doctorId = login?.type === "Doctor" ? login.id : null;
  const ordersAllowed = canUseOrders(login);
  const [ordersOpen, setOrdersOpen] = useState(false);

  const initialVisitRound = parseVisitRoundFromSearchParams(searchParams);

  const [mode, setMode] = useState("patient");
  const [visitRound, setVisitRound] = useState(initialVisitRound);
  const [status, setStatus] = useState("idle");
  const [userCaption, setUserCaption] = useState("—");
  const [assistantCaption, setAssistantCaption] = useState("Select a mode above, then press Start.");
  const [history, setHistory] = useState([]);
  // The Patient ID the session on screen belongs to: "" if it was started without
  // one, null while there is no session content.
  const [sessionOwner, setSessionOwner] = useState(null);
  // Counts sessions, so a reply that arrives after a reset is dropped.
  const sessionRef = useRef(0);
  const [errorMsg, setErrorMsg] = useState("");
  const [currentSpeaker, setCurrentSpeaker] = useState("doctor");

  const [patientIdInput, setPatientIdInput] = useState(() => searchParams.get("patientId") || "");
  const [debouncedPatientId, setDebouncedPatientId] = useState(() => searchParams.get("patientId") || "");
  const [visitDate, setVisitDate] = useState(() => toLocalISOString(new Date()));
  const [startTime, setStartTime] = useState("");
  const [endTime, setEndTime] = useState("");
  const [reasonForVisit, setReasonForVisit] = useState(DEFAULT_REASON_BY_ROUND[initialVisitRound]);
  const [clinicalSummary, setClinicalSummary] = useState("");
  const [summaryLoading, setSummaryLoading] = useState(false);
  const [saveLoading, setSaveLoading] = useState(false);

  const [loadedChart, setLoadedChart] = useState(null);
  const [chartLoading, setChartLoading] = useState(false);
  const [chartError, setChartError] = useState("");
  const [chartModalOpen, setChartModalOpen] = useState(false);

  const [doctorVerdict, setDoctorVerdict] = useState(null);
  const [doctorNotes, setDoctorNotes] = useState("");
  const [clinicianDisposition, setClinicianDisposition] = useState("");
  const [clinicianRating, setClinicianRating] = useState(0);
  const [reviewUnlocked, setReviewUnlocked] = useState(false);
  const [reviewSubmitted, setReviewSubmitted] = useState(false);
  const [reviewCollapsed, setReviewCollapsed] = useState(false);
  /** After Visit 1 Doctor Review saves to EHR, skip duplicate Visit Log saves this session. */
  const [visit1DoctorSavedThisSession, setVisit1DoctorSavedThisSession] = useState(false);

  const [aiCapturedRecommendation, setAiCapturedRecommendation] = useState("");
  const [aiCapturedDisposition, setAiCapturedDisposition] = useState(null);
  const [reasoningDecision, setReasoningDecision] = useState(null);
  const [reasoningLoading, setReasoningLoading] = useState(false);
  const [reasoningError, setReasoningError] = useState("");
  const [recommendationLoading, setRecommendationLoading] = useState(false);
  const [recommendationDelivered, setRecommendationDelivered] = useState(false);

  const [snackOpen, setSnackOpen] = useState(false);
  const [snackMsg, setSnackMsg] = useState("");

  const pcRef = useRef(null);
  const dcRef = useRef(null);
  const localStreamRef = useRef(null);
  const remoteAudioRef = useRef(null);
  const userLiveRef = useRef("");
  const assistantLiveRef = useRef("");
  const assistantFinalRef = useRef("");
  const userFinalRef = useRef("");
  const speakerRef = useRef("doctor");
  const bottomRef = useRef(null);
  const recommendationInFlightRef = useRef(false);
  const recommendationDeliveredRef = useRef(false);
  const recommendationSpeechTextRef = useRef("");
  const expectingRecommendationSpeechRef = useRef(false);

  const API_BASE = (
    import.meta.env.VITE_CLINICAL_REASONING_API_BASE || BASE_URL || "http://localhost:8080"
  ).replace(/\/$/, "");

  // Never show or save a previous patient's chart while another one loads.
  const chartContext = loadedChart && samePatient(loadedChart.patientId, patientIdInput) ? loadedChart : null;
  const selectedPatientRef = useRef(patientIdInput);
  selectedPatientRef.current = patientIdInput;
  const refreshChart = async (patientId) => {
    const res = await fetch(API_BASE + "/api/chat/chart-context?patientId=" + encodeURIComponent(patientId), {
      credentials: "include",
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data.chart && samePatient(patientId, selectedPatientRef.current)) setLoadedChart(data.chart);
  };

  useEffect(() => {
    setVisit1DoctorSavedThisSession(false);
  }, [sessionOwner, visitRound]);

  useEffect(() => {
    speakerRef.current = currentSpeaker;
  }, [currentSpeaker]);

  useEffect(() => {
    const fromUrl = searchParams.get("patientId");
    if (fromUrl) {
      setPatientIdInput(fromUrl);
      setDebouncedPatientId(fromUrl);
    }
  }, [searchParams]);

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedPatientId(patientIdInput), 400);
    return () => clearTimeout(timer);
  }, [patientIdInput]);

  useEffect(() => {
    const pid = String(debouncedPatientId || "").trim();
    if (!pid) {
      setLoadedChart(null);
      setChartError("");
      return;
    }

    let cancelled = false;
    setChartLoading(true);
    setChartError("");

    fetch(API_BASE + "/api/chat/chart-context?patientId=" + encodeURIComponent(pid), {
      credentials: "include",
    })
      .then(async (res) => {
        const data = await res.json().catch(() => ({}));
        if (cancelled) return;
        if (!res.ok) throw new Error(data.error || data.details || "Patient not found");
        setLoadedChart(data.chart);
      })
      .catch((e) => {
        if (cancelled) return;
        setLoadedChart(null);
        setChartError(e.message || "Could not load chart");
      })
      .finally(() => {
        if (!cancelled) setChartLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [debouncedPatientId, API_BASE]);

  const handleVisitRoundChange = (round) => {
    if (round === visitRound) return;
    if (status === "live" || status === "connecting") return;
    if (lock && !window.confirm(DISCARD_HIDDEN_SESSION)) return;
    setVisitRound(round);
    setReasonForVisit(DEFAULT_REASON_BY_ROUND[round]);
    resetSession();
  };

  useEffect(() => () => safeDisconnect(), []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (bottomRef.current) bottomRef.current.scrollIntoView({ behavior: "smooth" });
  }, [history]);

  const hasSessionContent =
    history.some((m) => m.who !== "system") ||
    !!(clinicalSummary.trim() || doctorNotes.trim() || aiCapturedRecommendation || reasoningDecision) ||
    !!(doctorVerdict || clinicianRating || clinicianDisposition);
  const sessionActive = status === "live" || status === "connecting";

  // A session started by recording is claimed then; one typed by hand is claimed
  // by the patient selected when its first content appears.
  useEffect(() => {
    if (hasSessionContent) setSessionOwner((owner) => (owner === null ? String(patientIdInput || "").trim() : owner));
    else if (!sessionActive) setSessionOwner(null);
  }, [hasSessionContent, sessionActive]); // eslint-disable-line react-hooks/exhaustive-deps

  const lock = hasSessionContent ? sessionLock(sessionOwner, patientIdInput) : null;

  useEffect(() => {
    if (!sessionActive && !hasSessionContent) setUserCaption("—");
  }, [patientIdInput]); // eslint-disable-line react-hooks/exhaustive-deps

  const discardSession = () => {
    if (!window.confirm(DISCARD_HIDDEN_SESSION)) return;
    resetSession();
    // The reason may have been typed for the other patient.
    setReasonForVisit(DEFAULT_REASON_BY_ROUND[visitRound]);
  };

  const returnToSessionPatient = () => {
    setPatientIdInput(sessionOwner);
    setDebouncedPatientId(sessionOwner);
  };

  const isSupported = useMemo(
    () =>
      typeof RTCPeerConnection !== "undefined" &&
      !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia),
    []
  );

  const showSnack = (msg) => {
    setSnackMsg(msg);
    setSnackOpen(true);
  };
  const setError = (msg) => {
    // The page treats an errored session as over, so stop listening.
    safeDisconnect();
    setErrorMsg(msg);
    setStatus("error");
  };

  const safeDisconnect = async () => {
    try {
      setStatus("idle");
      localStreamRef.current?.getTracks().forEach((t) => t.stop());
      localStreamRef.current = null;
      try {
        dcRef.current?.close();
      } catch {}
      dcRef.current = null;
      try {
        pcRef.current?.close();
      } catch {}
      pcRef.current = null;
      if (remoteAudioRef.current) remoteAudioRef.current.srcObject = null;
    } catch {}
  };

  const resetSession = () => {
    safeDisconnect();
    sessionRef.current += 1;
    setSessionOwner(null);
    userLiveRef.current = assistantLiveRef.current = assistantFinalRef.current = userFinalRef.current = "";
    setUserCaption("—");
    setAssistantCaption("Ready. Press Start to begin.");
    setHistory([]);
    setErrorMsg("");
    setClinicalSummary("");
    setDoctorVerdict(null);
    setDoctorNotes("");
    setClinicianDisposition("");
    setClinicianRating(0);
    setReviewUnlocked(false);
    setReviewSubmitted(false);
    setReviewCollapsed(false);
    setAiCapturedRecommendation("");
    setAiCapturedDisposition(null);
    setReasoningDecision(null);
    setReasoningLoading(false);
    setReasoningError("");
    setRecommendationLoading(false);
    setRecommendationDelivered(false);
    recommendationInFlightRef.current = false;
    recommendationDeliveredRef.current = false;
    expectingRecommendationSpeechRef.current = false;
    setVisitDate(toLocalISOString(new Date()));
    setStartTime("");
    setEndTime("");
  };

  const handleModeChange = (newMode) => {
    setOrdersOpen(false);
    if (status === "live" || status === "connecting") return;
    if (newMode === mode) return;
    if (lock && !window.confirm(DISCARD_HIDDEN_SESSION)) return;
    setMode(newMode);
    resetSession();
  };

  const startRealtime = async () => {
    if (!isSupported) {
      setError("Your browser doesn't support WebRTC microphone streaming.");
      return;
    }
    const pid = String(patientIdInput || "").trim();
    if (mode === "patient" && !pid) {
      setError("Enter a Patient ID so the AI can load EHR chart context before starting.");
      return;
    }
    if (mode === "patient" && chartError) {
      setError("Fix the patient chart error before starting: " + chartError);
      return;
    }

    setStatus("connecting");
    setErrorMsg("");
    setRecommendationDelivered(false);
    recommendationInFlightRef.current = false;
    recommendationDeliveredRef.current = false;
    expectingRecommendationSpeechRef.current = false;
    setReviewUnlocked(false);
    setReviewSubmitted(false);
    setReviewCollapsed(false);

    const reason = String(reasonForVisit || "").trim();
    const patientQuery =
      pid && (mode === "patient" || mode === "doctor")
        ? "&patientId=" +
          encodeURIComponent(pid) +
          (reason ? "&reasonForVisit=" + encodeURIComponent(reason) : "") +
          (mode === "patient" ? "&visitRound=" + encodeURIComponent(String(visitRound)) : "")
        : "";

    try {
      const secretRes = await fetch(
        API_BASE + "/api/chat/realtime/client-secret?mode=" + encodeURIComponent(mode) + patientQuery,
        { method: "GET", credentials: "include" }
      );
      if (!secretRes.ok) throw new Error("Failed to get client secret: " + await secretRes.text());
      const secretJson = await secretRes.json();
      const ephemeralKey = secretJson?.client_secret?.value || secretJson?.value;
      if (!ephemeralKey) throw new Error("Backend did not return client_secret.value");

      const pc = new RTCPeerConnection({ iceServers: [{ urls: "stun:stun.l.google.com:19302" }] });
      pcRef.current = pc;
      pc.ontrack = (event) => {
        const [stream] = event.streams;
        if (remoteAudioRef.current && stream) {
          remoteAudioRef.current.srcObject = stream;
          remoteAudioRef.current.muted = mode === "listen";
          remoteAudioRef.current.play().catch(() => {});
        }
      };

      const localStream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        video: false,
      });
      localStreamRef.current = localStream;
      localStream.getTracks().forEach((track) => pc.addTrack(track, localStream));

      const dc = pc.createDataChannel("oai-events");
      dcRef.current = dc;
      const instrRes = await fetch(
        API_BASE + "/api/chat/get-instructions?mode=" + mode + patientQuery,
        { credentials: "include" }
      );
      if (!instrRes.ok) throw new Error("Failed to fetch instructions");
      const { instructions } = await instrRes.json();

      dc.onopen = () => {
        const now = new Date();
        setVisitDate(toLocalISOString(now));
        setStartTime(toLocalTimeString(now));
        setEndTime("");
        setStatus("live");
        setSessionOwner(pid);
        setHistory([{ who: "system", text: "Session started — " + (MODES.find((m2) => m2.key === mode)?.label) + "." }]);
        setAssistantCaption(
          mode === "listen"
            ? "Recording… Toggle speaker before each turn."
            : "Connected. Start speaking — I'm listening."
        );
        sendEvent({
          type: "session.update",
          session: {
            type: "realtime",
            instructions,
            audio: {
              input: {
                turn_detection: { type: "server_vad" },
                transcription: { model: "gpt-4o-mini-transcribe" },
              },
            },
          },
        });
      };
      dc.onmessage = (e) => {
        try {
          handleRealtimeEvent(JSON.parse(e.data));
        } catch {}
      };
      dc.onerror = () => setError("Data channel error. Try again.");

      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      const sdpRes = await fetch(
        API_BASE + "/api/chat/realtime/sdp?model=gpt-realtime&mode=" + encodeURIComponent(mode) + patientQuery,
        { method: "POST", headers: { "Content-Type": "application/sdp" }, body: offer.sdp }
      );
      if (!sdpRes.ok) throw new Error("SDP exchange failed: " + await sdpRes.text());
      await pc.setRemoteDescription({ type: "answer", sdp: await sdpRes.text() });
    } catch (err) {
      console.error(err);
      await safeDisconnect();
      setError(err?.message || "Failed to start realtime session.");
    }
  };

  const fetchReasoningAgent = async (histSnapshot) => {
    const pid = String(patientIdInput || "").trim();
    if (!pid) return null;
    setReasoningLoading(true);
    setReasoningError("");
    const session = sessionRef.current;
    try {
      const res = await fetch(API_BASE + "/api/chat/reasoning-agent", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          patientId: pid,
          transcript: buildTranscriptFromHistory(histSnapshot),
          reasonForVisit: reasonForVisit || null,
          clinicalSummary: clinicalSummary || null,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || data.details || res.statusText);
      if (session !== sessionRef.current) return null;
      if (data.decision) setReasoningDecision(data.decision);
      return data;
    } catch (e) {
      console.error(e);
      if (session === sessionRef.current) setReasoningError(e?.message || "Reasoning agent failed.");
      return null;
    } finally {
      setReasoningLoading(false);
    }
  };

  const applyRecommendationResult = (data) => {
    const spoken = (data?.patient_spoken || data?.patient_closing || "").trim();
    const appDisp = data?.decision?.app_disposition || parseAiDisposition(data?.clinician_record) || null;
    if (spoken) {
      setAiCapturedRecommendation(spoken);
      setAssistantCaption(spoken);
    }
    if (data?.decision) setReasoningDecision(data.decision);
    if (appDisp) {
      setAiCapturedDisposition(appDisp);
      setClinicianDisposition(appDisp);
    }
    recommendationDeliveredRef.current = true;
    setRecommendationDelivered(true);
  };

  const speakWithBrowserTts = (text) => {
    if (typeof window === "undefined" || !window.speechSynthesis || !text) return;
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.rate = 0.95;
    window.speechSynthesis.speak(utterance);
  };

  const speakPatientRecommendation = (text) => {
    recommendationSpeechTextRef.current = text;
    const dc = dcRef.current;
    if (dc?.readyState === "open") {
      expectingRecommendationSpeechRef.current = true;
      sendEvent({
        type: "response.create",
        response: {
          instructions:
            "You are the clinician giving the patient their final visit recommendation. Speak warmly in plain language. " +
            "Deliver the following faithfully — keep all medication names, doses, test names, and instructions exactly as written. " +
            "Do not ask new interview questions. End with a brief goodbye:\n\n" +
            text,
        },
      });
      return;
    }
    speakWithBrowserTts(text);
  };

  const deliverPatientRecommendation = async (histSnapshot) => {
    if (recommendationInFlightRef.current || recommendationDeliveredRef.current) return;
    recommendationInFlightRef.current = true;
    setRecommendationLoading(true);
    setAssistantCaption("One moment — I'm reviewing your chart and putting your plan together…");
    try {
      const data = await fetchReasoningAgent(histSnapshot);
      const spoken = (data?.patient_spoken || data?.patient_closing || "").trim();
      if (!spoken) {
        showSnack("Could not generate a patient recommendation.");
        return;
      }
      setHistory((h) => [...h, { who: "assistant", text: spoken, recommendation: true }]);
      speakPatientRecommendation(spoken);
      applyRecommendationResult(data);
    } catch (e) {
      console.error(e);
      showSnack(e?.message || "Recommendation failed.");
    } finally {
      recommendationInFlightRef.current = false;
      setRecommendationLoading(false);
    }
  };

  const endRealtime = async () => {
    const histSnapshot = history;
    const hadConversation = histSnapshot.some((m) => m.who !== "system");
    setEndTime(toLocalTimeString(new Date()));

    if (mode === "patient" && visitRound === 2 && hadConversation && !recommendationDeliveredRef.current) {
      await deliverPatientRecommendation(histSnapshot);
    }

    await safeDisconnect();

    if (mode === "patient" && hadConversation) {
      setReviewUnlocked(true);
      setReviewCollapsed(false);
      if (visitRound === 2) {
        if (!recommendationDeliveredRef.current) {
          setAssistantCaption("Session ended. Review is below.");
        }
      } else {
        setAssistantCaption("Session ended. Generate a summary, then complete Doctor Review.");
      }
    } else {
      setAssistantCaption("Session ended.");
    }
  };

  const sendEvent = (obj) => {
    const dc = dcRef.current;
    if (dc?.readyState === "open") dc.send(JSON.stringify(obj));
  };

  const commitToHistory = (who, text, extra = {}) => {
    const c = (text || "").trim();
    if (!c) return;
    setHistory((h) => [...h, { who, text: c, ...extra }]);
  };

  const handleRealtimeEvent = (msg) => {
    if (!msg || typeof msg !== "object") return;
    if (msg.type === "error") {
      const errMsg = msg?.error?.message || "Unknown realtime error";
      if (expectingRecommendationSpeechRef.current && recommendationSpeechTextRef.current) {
        expectingRecommendationSpeechRef.current = false;
        speakWithBrowserTts(recommendationSpeechTextRef.current);
        return;
      }
      setError(errMsg);
      return;
    }
    if (
      msg.type === "input_audio_transcription.delta" ||
      msg.type === "conversation.item.input_audio_transcription.delta"
    ) {
      const d = msg.delta || msg?.transcription?.delta || "";
      if (d) {
        userLiveRef.current += d;
        setUserCaption(userLiveRef.current.trim() || "—");
      }
      return;
    }
    if (
      msg.type === "input_audio_transcription.completed" ||
      msg.type === "conversation.item.input_audio_transcription.completed"
    ) {
      const t = msg.text || msg.transcript || msg?.transcription?.text || userLiveRef.current || "";
      if (t.trim()) {
        userFinalRef.current = t.trim();
        commitToHistory("you", t.trim(), { speaker: speakerRef.current });
        setUserCaption(t.trim());
      }
      userLiveRef.current = "";
      return;
    }
    if (msg.type === "response.output_audio_transcript.delta" || msg.type === "response.audio_transcript.delta") {
      const d = msg.delta || "";
      if (d) {
        assistantLiveRef.current += d;
        setAssistantCaption(assistantLiveRef.current.trim() || "…");
      }
      return;
    }
    if (
      msg.type === "response.output_audio_transcript.done" ||
      msg.type === "response.audio_transcript.done" ||
      msg.type === "response.completed"
    ) {
      const t = msg.transcript || msg.text || assistantLiveRef.current || assistantFinalRef.current || "";
      if (t.trim()) {
        assistantFinalRef.current = t.trim();
        if (expectingRecommendationSpeechRef.current) {
          expectingRecommendationSpeechRef.current = false;
          setAssistantCaption(t.trim());
          assistantLiveRef.current = "";
          return;
        }
        setHistory((h) => {
          const next = [...h, { who: "assistant", text: t.trim() }];
          if (
            mode === "patient" &&
            visitRound === 2 &&
            detectInterviewBridge(t.trim()) &&
            !recommendationDeliveredRef.current &&
            !recommendationInFlightRef.current
          ) {
            setTimeout(() => deliverPatientRecommendation(next), 0);
          }
          return next;
        });
        setAssistantCaption(t.trim());
      }
      assistantLiveRef.current = "";
    }
  };

  const handleGenerateSummary = async () => {
    const transcript = buildTranscriptFromHistory(history);
    if (!transcript.trim()) {
      showSnack("Run a session first — nothing to summarize.");
      return;
    }
    setSummaryLoading(true);
    const session = sessionRef.current;
    try {
      const res = await fetch(API_BASE + "/api/chat/clinical-interview/summary", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "omit",
        body: JSON.stringify({ transcript }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || data.details || res.statusText);
      if (session !== sessionRef.current) return;
      if (data.summary) setClinicalSummary(data.summary);
      else throw new Error("No summary returned");
    } catch (e) {
      console.error(e);
      showSnack(e?.message || "Could not generate summary.");
    } finally {
      setSummaryLoading(false);
    }
  };

  const submitTriageReview = async (patientId) => {
    const agreeWithAi =
      doctorVerdict === "agree" ? "yes" : doctorVerdict === "partial" ? "partial" : "no";
    const resolvedDisposition =
      doctorVerdict === "agree"
        ? clinicianDisposition || reasoningDecision?.app_disposition || aiCapturedDisposition
        : clinicianDisposition;
    const res = await fetch(API_BASE + "/api/chat/triage-review", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify({
        patientId,
        doctorId: doctorId || null,
        aiDisposition: aiRecommendationDisposition || aiCapturedDisposition,
        aiRecommendation: aiCapturedRecommendation || clinicalSummary,
        clinicianDisposition: resolvedDisposition,
        agreeWithAi,
        rating: clinicianRating,
        comments: doctorNotes.trim() || null,
        transcript: buildTranscriptFromHistory(history),
        doctorVerdict,
        reasonForVisit: reasonForVisit || "Follow-up visit",
        symptoms:
          chartContext?.priorTriage?.find((t) => t.symptoms && !/follow-?up/i.test(t.symptoms))
            ?.symptoms ||
          chartContext?.priorTriage?.[0]?.symptoms ||
          null,
        clinicalSummary: clinicalSummary || null,
        // Do not persist the spoken patient script into the visit record.
        patientSpoken: null,
        treatmentPlan: reasoningDecision?.treatment_plan || [],
        orderedTests: reasoningDecision?.ordered_tests || [],
        visitDate,
        startTime,
        endTime,
        saveVisit: true,
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || data.details || res.statusText);
    return data;
  };

  const handleSaveVisit = async () => {
    const patientId = String(patientIdInput || "").trim();
    if (!patientId) {
      showSnack("Enter a Patient ID to save.");
      return;
    }
    if (mode === "patient" && visitRound === 1 && visit1DoctorSavedThisSession) {
      showSnack(
        "Visit 1 already saved via Doctor Review — skipping Visit Log to avoid a duplicate EHR record."
      );
      return;
    }
    const notes = clinicalSummary;
    if (!notes.trim()) {
      showSnack("Generate or enter a summary before saving.");
      return;
    }

    setSaveLoading(true);
    try {
      const res = await fetch(API_BASE + "/api/chat/visit-log", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "omit",
        body: JSON.stringify({
          patientId,
          doctorId,
          visitRound: mode === "patient" ? visitRound : 2,
          reasonForVisit:
            reasonForVisit ||
            (mode === "patient" && visitRound === 1 ? "Clinical intake" : "Follow-up visit"),
          symptoms:
            chartContext?.priorTriage?.find((t) => t.symptoms && !/follow-?up/i.test(t.symptoms))
              ?.symptoms ||
            (mode === "patient" && visitRound === 1 ? reasonForVisit : null) ||
            null,
          clinicalSummary: notes,
          transcript:
            mode === "patient" && visitRound === 1
              ? buildTranscriptFromHistory(history)
              : null,
          visitDate,
          startTime,
          endTime,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || data.details || res.statusText);

      await refreshChart(patientId);

      showSnack(
        data?.recordId
          ? `Visit saved to healthcare_records (record ${data.recordId}).`
          : "Visit saved to healthcare_records."
      );
    } catch (e) {
      console.error(e);
      showSnack(e?.message || "Save failed.");
    } finally {
      setSaveLoading(false);
    }
  };

  const buildRound1VisitNotes = () => {
    if (doctorVerdict === "agree") return null;
    if (doctorVerdict === "partial") return doctorNotes.trim() || null;
    if (doctorVerdict === "disagree") return doctorNotes.trim() || null;
    return null;
  };

  const handleRound1DoctorSend = async () => {
    const session = sessionRef.current;
    if (!reviewUnlocked) {
      showSnack("End the patient interview before completing review.");
      return;
    }
    if (!doctorVerdict) {
      showSnack("Select Agree / Partially Agree / Disagree.");
      return;
    }
    if (!clinicalSummary.trim()) {
      showSnack("Generate or enter a clinical summary first.");
      return;
    }
    if ((doctorVerdict === "partial" || doctorVerdict === "disagree") && !doctorNotes.trim()) {
      showSnack("Enter notes for your verdict.");
      return;
    }
    if (!clinicianRating) {
      showSnack("Rate the intake summary (1–5 stars).");
      return;
    }
    const patientId = String(patientIdInput || "").trim();
    if (!patientId) {
      showSnack("Enter a Patient ID to save.");
      return;
    }

    const notes = buildRound1VisitNotes();
    setSaveLoading(true);
    try {
      const res = await fetch(API_BASE + "/api/chat/round1-visit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "omit",
        body: JSON.stringify({
          patientId,
          doctorId,
          doctorVerdict,
          reasonForVisit: reasonForVisit || "Clinical intake",
          clinicalSummary,
          recommendedNotes: notes,
          visitDate,
          startTime,
          endTime,
          rating: clinicianRating,
          comments: doctorNotes.trim() || null,
          transcript: buildTranscriptFromHistory(history),
          saveFeedback: true,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || data.details || res.statusText);

      await refreshChart(patientId);

      if (session === sessionRef.current) {
        setReviewSubmitted(true);
        setVisit1DoctorSavedThisSession(true);
      }
      showSnack(
        data?.feedback?.reviewId
          ? "Visit 1 + doctor feedback saved — switch to Visit 2 for follow-up."
          : "Visit 1 saved — available for Visit 2 follow-up."
      );
    } catch (e) {
      console.error(e);
      showSnack(e?.message || "Save failed.");
    } finally {
      setSaveLoading(false);
    }
  };

  const handleSendToEHospital = async () => {
    const session = sessionRef.current;
    const needsClinicianDisposition = doctorVerdict === "partial" || doctorVerdict === "disagree";
    const effectiveClinicianDisposition =
      doctorVerdict === "agree"
        ? clinicianDisposition || reasoningDecision?.app_disposition || aiCapturedDisposition
        : clinicianDisposition;

    if (mode === "patient") {
      if (!reviewUnlocked) {
        showSnack("End the patient interview before completing review.");
        return;
      }
      if (!isRound2) {
        await handleRound1DoctorSend();
        return;
      }
      if (!doctorVerdict) {
        showSnack("Select Agree / Partially Agree / Disagree.");
        return;
      }
      if (needsClinicianDisposition && !clinicianDisposition) {
        showSnack("Select your plan: Discharge, Further testing, or Prescribe meds.");
        return;
      }
      if (doctorVerdict === "agree" && !effectiveClinicianDisposition) {
        showSnack("AI plan was not detected — select a disposition or re-run the interview.");
        return;
      }
      if (!clinicianRating) {
        showSnack("Rate the interview (1–5 stars).");
        return;
      }
      const pid = String(patientIdInput || "").trim();
      setSaveLoading(true);
      try {
        if (pid) {
          const result = await submitTriageReview(pid);
          await refreshChart(pid);

          if (session === sessionRef.current) {
            setReviewSubmitted(true);
            setReviewCollapsed(true);
          }
          showSnack(
            result?.visit?.recordId
              ? "Visit saved to healthcare_records · feedback saved for training."
              : "Review complete."
          );
        } else {
          setReviewSubmitted(true);
          setReviewCollapsed(true);
          showSnack("Review complete (no patient ID — visit not saved).");
        }
      } catch (e) {
        console.error(e);
        showSnack(e?.message || "Could not save review.");
      } finally {
        setSaveLoading(false);
      }
      return;
    }

    await handleSaveVisit();
  };

  const dictationUnsupported = () => showSnack("Voice dictation not supported in this browser.");
  const appendDictation = (setter) => (t) => setter((prev) => (prev ? prev + " " + t : t));

  const activeMode = MODES.find((m) => m.key === mode);
  const dictationScope = patientIdInput + "|" + sessionRef.current;
  const isLive = status === "live";
  const isConnecting = status === "connecting";
  const orbClass = isConnecting ? "orb orb-pulse" : isLive ? "orb orb-wobble" : status === "error" ? "orb orb-error" : "orb";
  const isDocMode = mode === "doctor";
  const isPatMode = mode === "patient";
  const isListenMode = mode === "listen";
  const isRound2 = visitRound === 2;
  const needsClinicianDisposition = doctorVerdict === "partial" || doctorVerdict === "disagree";
  const effectiveClinicianDisposition =
    doctorVerdict === "agree"
      ? clinicianDisposition || reasoningDecision?.app_disposition || aiCapturedDisposition
      : clinicianDisposition;
  const aiRecommendationDisposition =
    reasoningDecision?.app_disposition || aiCapturedDisposition;
  const canSendReview =
    reviewUnlocked &&
    doctorVerdict &&
    clinicianRating > 0 &&
    (doctorVerdict === "agree"
      ? !!(clinicianDisposition || aiRecommendationDisposition)
      : !!clinicianDisposition && doctorNotes.trim());

  const reviewVerdictLabel = VERDICTS.find((v) => v.key === doctorVerdict)?.label;
  const reviewDispositionLabel =
    DISPOSITIONS.find((d) => d.key === effectiveClinicianDisposition)?.label;

  const canSendRound1Review =
    reviewUnlocked &&
    doctorVerdict &&
    clinicalSummary.trim() &&
    clinicianRating > 0 &&
    (doctorVerdict === "agree" || doctorNotes.trim());

  const visitLogCompact =
    isRound2 && reviewUnlocked && !reviewCollapsed && !(reviewSubmitted && reviewCollapsed);
  const reviewSheetOpen = reviewUnlocked && !reviewCollapsed;

  const visitLogPanel = (
    <div className={"panel visit-log-panel" + (visitLogCompact ? " visit-log-compact" : "")}>
      <div className="panel-header">Visit Log</div>

      <div className="visit-log-scroll panel-scroll">
      <label className="form-label patient-id-field">Patient ID</label>
      <input
        className="form-input patient-id-field"
        type="number"
        placeholder="e.g. 1 or 9102"
        value={patientIdInput}
        disabled={isLive || isConnecting}
        onChange={(e) => setPatientIdInput(e.target.value)}
      />

      {(isPatMode || isListenMode) && (
        <div className="chart-snapshot">
          <div className="chart-snapshot-header">
            <div className="form-label" style={{ marginBottom: 0 }}>
              EHR Chart (TA API)
            </div>
            {chartContext && (
              <ViewFullChartButton onClick={() => setChartModalOpen(true)} />
            )}
          </div>
          {chartLoading && <div className="form-hint">Loading chart…</div>}
          {!chartLoading && chartError && <div className="chart-snapshot-error">{chartError}</div>}
          {!chartLoading && chartContext && (
            <>
              <div className="chart-snapshot-name">{chartContext.displayName}</div>
              <div className="form-hint visit-log-expandable">
                {[chartContext.demographics?.age != null && `Age ${chartContext.demographics.age}`, chartContext.demographics?.gender]
                  .filter(Boolean)
                  .join(" · ")}
              </div>
              {chartContext.priorTriage?.length > 0 && (
                <div className="form-hint visit-log-expandable">
                  Prior triage: {chartContext.priorTriage[0].clinicalSummary?.slice(0, 70)}
                  {(chartContext.priorTriage[0].clinicalSummary?.length || 0) > 70 ? "…" : ""}
                </div>
              )}
              {chartContext.testResults?.length > 0 && (
                <div className="form-hint visit-log-expandable">
                  Tests ({chartContext.testResults.length}):{" "}
                  {chartContext.testResults
                    .slice(0, 2)
                    .map((t) => `${t.testName || t.testType} (${t.result})`)
                    .join("; ")}
                  {chartContext.testResults.length > 2 ? "…" : ""}
                </div>
              )}
              {(chartContext.wearableVitals?.length > 0 || chartContext.wearableWorkouts?.length > 0) && (
                <div className="form-hint visit-log-expandable">
                  Wearables:{" "}
                  {chartContext.wearableVitals?.length
                    ? `${chartContext.wearableVitals.length} vitals`
                    : ""}
                  {chartContext.wearableVitals?.length && chartContext.wearableWorkouts?.length ? " · " : ""}
                  {chartContext.wearableWorkouts?.length
                    ? `${chartContext.wearableWorkouts.length} workouts`
                    : ""}
                  {chartContext.wearableVitals?.[0]?.heartRate != null
                    ? ` · latest HR ${chartContext.wearableVitals[0].heartRate}`
                    : ""}
                </div>
              )}
              <div className="chart-snapshot-ok">Chart loaded — AI will use this at Start</div>
            </>
          )}
          {!chartLoading && !chartContext && !chartError && (
            <div className="form-hint">Enter a patient ID to load EHR before Start.</div>
          )}
        </div>
      )}

      <div className="visit-log-expandable">
      <label className="form-label">Date of visit</label>
      <input className="form-input" type="date" value={visitDate} onChange={(e) => setVisitDate(e.target.value)} />

      <div style={{ display: "flex", gap: 8 }}>
        <div style={{ flex: 1 }}>
          <label className="form-label">Start</label>
          <input className="form-input" type="time" value={startTime} onChange={(e) => setStartTime(e.target.value)} />
        </div>
        <div style={{ flex: 1 }}>
          <label className="form-label">End</label>
          <input className="form-input" type="time" value={endTime} onChange={(e) => setEndTime(e.target.value)} />
        </div>
      </div>
      <div className="form-hint" style={{ marginTop: -4 }}>
        Start and end times fill in when you start and end the session. You can edit them here.
      </div>

      <label className="form-label">Reason for visit</label>
      <input className="form-input" type="text" value={reasonForVisit} onChange={(e) => setReasonForVisit(e.target.value)} />

      {!isDocMode && (
        <button
          className="btn-outline"
          style={{ color: "#1d4ed8", borderColor: "#1d4ed8", marginTop: 6 }}
          onClick={handleGenerateSummary}
          disabled={summaryLoading || history.filter((m) => m.who !== "system").length === 0}
        >
          {summaryLoading ? "Generating…" : "Generate AI Summary"}
        </button>
      )}

      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginTop: 6 }}>
        <label className="form-label">{isDocMode ? "Observations" : "Summary (editable)"}</label>
        {(isDocMode || isListenMode) && (
          <MicButton
                    scope={dictationScope}
            className="dictate-btn"
            title="Click to dictate"
            onUnsupported={dictationUnsupported}
            onResult={appendDictation(setClinicalSummary)}
          />
        )}
      </div>
      <textarea
        className="form-textarea"
        rows={isDocMode ? 9 : 6}
        value={clinicalSummary}
        onChange={(e) => setClinicalSummary(e.target.value)}
        placeholder={
          isDocMode
            ? "Type or click the mic to dictate observations…"
            : isListenMode
              ? "Click Generate AI Summary, type notes, or use the mic…"
              : "Click Generate AI Summary or type notes…"
        }
      />

      </div>
      </div>

      <div className="visit-log-footer">
        <button
          className="btn-primary visit-log-save-btn"
          onClick={handleSaveVisit}
          disabled={
            saveLoading || (isPatMode && !isRound2 && visit1DoctorSavedThisSession)
          }
        >
          {saveLoading
            ? "Saving…"
            : isPatMode && !isRound2 && visit1DoctorSavedThisSession
              ? "Already saved"
              : "Save Visit"}
        </button>
        <div className="form-hint">
          {isPatMode && isRound2
            ? "Saves this visit summary to healthcare_records. Doctor Review still saves feedback + final plan."
            : isPatMode && !isRound2 && visit1DoctorSavedThisSession
              ? "Visit 1 already saved via Doctor Review — Save Visit is skipped to avoid a duplicate EHR row."
              : isPatMode && !isRound2
                ? "Optional draft save to healthcare_records. Prefer Doctor Review for the final Visit 1 record (includes verdict + interview excerpt)."
                : "Saves notes to healthcare_records for this patient."}
        </div>
      </div>
    </div>
  );

  const round1DoctorReviewPanel =
    isPatMode && !isRound2 && reviewUnlocked ? (
      <div className="panel round1-doctor-review">
        <div className="panel-header">Doctor Review</div>
        <div className="form-hint" style={{ marginTop: -4 }}>
          Generate a summary in the Visit Log, then record your verdict and rating (lighter than Visit 2 — no disposition pills).
        </div>

        <div className="verdict-row">
          {VERDICTS.map((v) => (
            <button
              key={v.key}
              type="button"
              className="verdict-btn"
              disabled={reviewSubmitted}
              style={
                doctorVerdict === v.key
                  ? { background: v.color, color: "#fff", borderColor: v.color }
                  : {}
              }
              onClick={() => {
                setDoctorVerdict(v.key);
                if (v.key === "agree") setDoctorNotes("");
              }}
            >
              {v.label}
            </button>
          ))}
        </div>

        {(doctorVerdict === "agree" || doctorVerdict === "partial") && (
          <div className="ai-rec-box">
            <div className="form-label" style={{ color: "#1d4ed8", marginBottom: 6 }}>
              AI Recommendation
            </div>
            {clinicalSummary.trim() ? (
              <ClinicalResponseCard text={clinicalSummary} />
            ) : (
              <div className="form-hint">Generate AI Summary in the Visit Log above.</div>
            )}
          </div>
        )}

        {(doctorVerdict === "partial" || doctorVerdict === "disagree") && (
          <>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
              <label className="form-label">
                {doctorVerdict === "partial"
                  ? "Doctor's Additional Notes"
                  : "Doctor's Recommendation"}
              </label>
              {!reviewSubmitted && (
                <MicButton
                    scope={dictationScope}
                  className="dictate-btn"
                  title="Click to dictate"
                  onUnsupported={dictationUnsupported}
                  onResult={appendDictation(setDoctorNotes)}
                />
              )}
            </div>
            <textarea
              className="form-textarea"
              rows={4}
              value={doctorNotes}
              disabled={reviewSubmitted}
              onChange={(e) => setDoctorNotes(e.target.value)}
              placeholder={
                doctorVerdict === "partial"
                  ? "Add your additional clinical notes… or use the mic"
                  : "Enter your clinical recommendation… or use the mic"
              }
            />
          </>
        )}

        {doctorVerdict && (
          <div>
            <div className="form-label">Rate intake summary</div>
            <div className="review-stars">
              {[1, 2, 3, 4, 5].map((n) => (
                <button
                  key={n}
                  type="button"
                  className={"review-star" + (clinicianRating >= n ? " review-star-on" : "")}
                  disabled={reviewSubmitted}
                  onClick={() => setClinicianRating(n)}
                  aria-label={`${n} star${n > 1 ? "s" : ""}`}
                >
                  ★
                </button>
              ))}
            </div>
          </div>
        )}

        {doctorVerdict && !reviewSubmitted && (
          <button
            className="btn-primary"
            style={{ background: canSendRound1Review ? "#16a34a" : "#94a3b8" }}
            onClick={handleRound1DoctorSend}
            disabled={saveLoading || !canSendRound1Review}
          >
            {saveLoading ? "Saving…" : "Save visit + feedback"}
          </button>
        )}
        {reviewSubmitted && (
          <div className="form-hint" style={{ color: "#16a34a", fontWeight: 700 }}>
            Visit + feedback saved — switch to Visit 2 for follow-up.
          </div>
        )}
      </div>
    ) : null;

  const doctorReviewDock =
    isPatMode && isRound2 && reviewUnlocked ? (
      <div
        className={
          "review-dock" +
          (reviewSheetOpen ? " review-dock-open" : " review-dock-collapsed")
        }
      >
        {reviewCollapsed ? (
          <div className="review-sheet-collapsed-row">
            <button
              type="button"
              className="review-sheet-collapsed-main"
              onClick={() => setReviewCollapsed(false)}
            >
              <span className="review-sheet-collapsed-title">
                {reviewSubmitted ? "Doctor review complete" : "Doctor review"}
              </span>
              <span className="review-sheet-collapsed-meta">
                {reviewSubmitted ? (
                  <>
                    {reviewVerdictLabel || "—"}
                    {reviewDispositionLabel ? ` · ${reviewDispositionLabel}` : ""}
                    {clinicianRating > 0 ? ` · ${clinicianRating}★` : ""}
                  </>
                ) : (
                  <>
                    {reasoningDecision?.disposition
                      ? REASONING_DISPOSITION_LABELS[reasoningDecision.disposition] ||
                        reasoningDecision.disposition
                      : "Tap to review AI recommendation"}
                    {reasoningLoading ? " · Analyzing…" : ""}
                  </>
                )}
              </span>
            </button>
            {reviewSubmitted ? (
              <button
                type="button"
                className="btn-secondary doctor-review-expand-btn"
                onClick={() => {
                  setReviewCollapsed(false);
                  setReviewSubmitted(false);
                }}
              >
                Edit
              </button>
            ) : (
              <button
                type="button"
                className="btn-secondary doctor-review-expand-btn"
                onClick={() => setReviewCollapsed(false)}
              >
                Open
              </button>
            )}
          </div>
        ) : (
          <>
            <div className="review-sheet-header">
              <div>
                <div className="review-sheet-title">Doctor review</div>
                <div className="form-hint" style={{ marginTop: 2 }}>
                  Review AI recommendation and submit your verdict
                </div>
              </div>
              <button
                type="button"
                className="btn-secondary review-sheet-collapse-btn"
                onClick={() => setReviewCollapsed(true)}
              >
                Collapse
              </button>
            </div>

            <div className="review-sheet-body">
              {(chartContext || chartLoading || chartError) && (
                <div className="chart-review-strip">
                  <div>
                    <div className="form-label" style={{ fontSize: 11, marginBottom: 2 }}>
                      EHR chart (AI context)
                    </div>
                    {chartLoading && <div className="form-hint">Loading chart…</div>}
                    {chartError && <div className="chart-snapshot-error">{chartError}</div>}
                    {chartContext && (
                      <div className="form-hint" style={{ margin: 0 }}>
                        {chartContext.displayName}
                        {chartContext.testResults?.length
                          ? ` · ${chartContext.testResults.length} tests`
                          : ""}
                        {chartContext.wearableVitals?.length
                          ? ` · ${chartContext.wearableVitals.length} wearable readings`
                          : ""}
                      </div>
                    )}
                  </div>
                  <ViewFullChartButton
                    onClick={() => setChartModalOpen(true)}
                    disabled={!chartContext || chartLoading}
                  />
                </div>
              )}

              <div className="form-label" style={{ fontSize: 11, marginBottom: 4 }}>
                AI recommendation
              </div>
              {reasoningLoading && (
                <div className="form-hint" style={{ marginBottom: 6 }}>
                  Analyzing chart and interview…
                </div>
              )}
              <div className="disposition-pill-row">
                {DISPOSITIONS.map((d) => {
                  const isAiPick = aiRecommendationDisposition === d.key;
                  return (
                    <span
                      key={d.key}
                      className={
                        "review-disposition-pill review-disposition-" +
                        d.key +
                        (isAiPick ? " disposition-pill-ai" : " disposition-pill-muted")
                      }
                      title={d.desc}
                    >
                      {d.label}
                    </span>
                  );
                })}
              </div>
              {!reasoningLoading && !aiRecommendationDisposition && (
                <div className="form-hint" style={{ marginTop: 4 }}>
                  Recommendation will appear after chart review.
                </div>
              )}
              {aiCapturedRecommendation && (
                <div className="patient-closing-box">
                  <div className="form-label" style={{ fontSize: 10, marginBottom: 4 }}>
                    Shared with patient
                  </div>
                  <p className="patient-closing-text">{aiCapturedRecommendation}</p>
                </div>
              )}

              <ReasoningAgentPanel
                decision={reasoningDecision}
                loading={reasoningLoading}
                error={reasoningError}
              />

              <div className="verdict-row">
                {VERDICTS.map((v) => (
                  <button
                    key={v.key}
                    type="button"
                    className="verdict-btn"
                    disabled={reviewSubmitted}
                    style={
                      doctorVerdict === v.key
                        ? { background: v.color, color: "#fff", borderColor: v.color }
                        : {}
                    }
                    onClick={() => {
                      setDoctorVerdict(v.key);
                      if (v.key === "agree" && aiRecommendationDisposition) {
                        setClinicianDisposition(aiRecommendationDisposition);
                      } else if (v.key !== "agree") {
                        setClinicianDisposition("");
                      }
                    }}
                  >
                    {v.label}
                  </button>
                ))}
              </div>

              {needsClinicianDisposition && (
                <div>
                  <div className="form-label" style={{ fontSize: 11 }}>
                    Your decision *
                  </div>
                  <div className="disposition-pill-row disposition-pill-row-select">
                    {DISPOSITIONS.map((d) => (
                      <button
                        key={d.key}
                        type="button"
                        className={
                          "review-disposition-pill review-disposition-" +
                          d.key +
                          (clinicianDisposition === d.key ? " disposition-pill-selected" : "")
                        }
                        disabled={reviewSubmitted}
                        onClick={() => setClinicianDisposition(d.key)}
                        title={d.desc}
                      >
                        {d.label}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div>
                <div className="form-label">Interview quality *</div>
                <div className="review-stars">
                  {[1, 2, 3, 4, 5].map((n) => (
                    <button
                      key={n}
                      type="button"
                      className={"review-star" + (clinicianRating >= n ? " review-star-on" : "")}
                      disabled={reviewSubmitted}
                      onClick={() => setClinicianRating(n)}
                      aria-label={n + " stars"}
                    >
                      ★
                    </button>
                  ))}
                </div>
              </div>

              {doctorVerdict && (
                <div className="review-notes-block">
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                    <label className="form-label">
                      {doctorVerdict === "agree"
                        ? "Notes (optional)"
                        : doctorVerdict === "partial"
                          ? "Additional notes *"
                          : "Your recommendation *"}
                    </label>
                    {!reviewSubmitted && (
                      <MicButton
                    scope={dictationScope}
                        className="dictate-btn"
                        title="Click to dictate"
                        onUnsupported={dictationUnsupported}
                        onResult={appendDictation(setDoctorNotes)}
                      />
                    )}
                  </div>
                  <textarea
                    className="form-textarea review-notes-textarea"
                    rows={4}
                    value={doctorNotes}
                    disabled={reviewSubmitted}
                    onChange={(e) => setDoctorNotes(e.target.value)}
                    placeholder={
                      doctorVerdict === "agree"
                        ? "Optional notes for the record…"
                        : doctorVerdict === "partial"
                          ? "What would you add or change?"
                          : "Enter your clinical recommendation…"
                    }
                  />
                </div>
              )}

              {doctorVerdict && !reviewSubmitted && (
                <button
                  className="btn-primary review-sheet-submit"
                  style={{ background: canSendReview ? "#16a34a" : "#94a3b8" }}
                  onClick={handleSendToEHospital}
                  disabled={saveLoading || !canSendReview}
                >
                  {saveLoading ? "Sending…" : "Send to eHospital"}
                </button>
              )}
            </div>
          </>
        )}
      </div>
    ) : null;

  const VoiceControls = ({ captionYouLabel = "You", showAssistantCaption = true }) => (
    <>
      <div className={orbClass} style={{ background: activeMode.orbGrad, boxShadow: activeMode.orbShadow }} />
      <div className="status-badge">
        {status === "idle" ? "Ready" : status === "connecting" ? "Connecting…" : status === "live" ? "Live" : "Error"}
      </div>
      {errorMsg && <div className="error-banner">{errorMsg}</div>}
      <div className="caption-block" style={{ borderLeftColor: activeMode.color }}>
        <div className="caption-label">{captionYouLabel}</div>
        <div className="caption-text">{userCaption || "—"}</div>
      </div>
      {showAssistantCaption && (
        <div className="caption-block" style={{ borderLeftColor: "#1d4ed8" }}>
          <div className="caption-label">AI Response</div>
          <div className="caption-text">{assistantCaption}</div>
        </div>
      )}
      {isPatMode && isRound2 && isLive && recommendationLoading && (
        <div className="handoff-clinician-banner">
          Reviewing your chart and preparing your recommendation…
        </div>
      )}
      {isPatMode && isRound2 && isLive && recommendationDelivered && !recommendationLoading && (
        <div className="handoff-clinician-banner recommendation-delivered-banner">
          Recommendation delivered. Click <em>End Session</em> when ready for clinician review.
        </div>
      )}
      <div className="btn-row">
        <button
          className="btn-primary"
          style={{ background: isLive ? "#dc2626" : activeMode.color }}
          onClick={isLive || isConnecting ? endRealtime : startRealtime}
          disabled={!isSupported || isConnecting || recommendationLoading}
        >
          {isConnecting
            ? "Connecting…"
            : isLive
              ? recommendationLoading
                ? "Preparing plan…"
                : "End Session"
              : "Start Session"}
        </button>
        <button className="btn-secondary" onClick={resetSession} disabled={isConnecting || isLive}>
          Reset
        </button>
      </div>
    </>
  );

  const renderPatient = () => (
    <div className="patient-layout">
      <div className="grid-3col patient-grid">
      <div className="panel panel-voice-area">
        <VoiceControls captionYouLabel="Patient (You)" />
      </div>
      <div className="panel panel-scroll">
        <div className="panel-header">Conversation</div>
        <div className="log-scroll">
          {history.length === 0 ? (
            <div className="log-empty">Your conversation will appear here once the session begins.</div>
          ) : (
            history.map((m, i) => {
              if (m.who === "system")
                return (
                  <div key={i} className="msg msg-system">
                    <span>{m.text}</span>
                  </div>
                );
              return (
                <div key={i} className={"msg " + (m.who === "assistant" ? "msg-ai" : "msg-patient")}>
                  <div className="msg-who">{m.who === "assistant" ? "AI" : "Patient"}</div>
                  <div className="msg-text">{m.text}</div>
                </div>
              );
            })
          )}
          <div ref={bottomRef} />
        </div>
      </div>
      <div className={"right-col-stack" + (visitLogCompact ? " right-col-review-active" : "")}>
        {visitLogPanel}
        {round1DoctorReviewPanel}
      </div>
      </div>
      {doctorReviewDock}
    </div>
  );

  const renderListen = () => {
    const doctorLines = history.filter((m) => m.speaker === "doctor");
    const patientLines = history.filter((m) => m.speaker === "patient");
    const hasContent = history.filter((m) => m.who !== "system").length > 0;
    return (
      <div className="grid-listen-outer">
        <div className="grid-listen-inner">
          <div className="panel listen-controls-panel">
            <div className="listen-top-row">
              <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                <div className={"record-dot" + (isLive ? " record-dot-live" : "")} />
                <span className="panel-header" style={{ margin: 0 }}>
                  {isLive ? "Recording in progress…" : "Ready to record"}
                </span>
              </div>
              <div className="btn-row" style={{ margin: 0 }}>
                <button
                  className="btn-primary"
                  style={{ background: isLive ? "#dc2626" : activeMode.color }}
                  onClick={isLive || isConnecting ? endRealtime : startRealtime}
                  disabled={!isSupported || isConnecting}
                >
                  {isConnecting ? "Connecting…" : isLive ? "Stop Recording" : "Start Recording"}
                </button>
                <button className="btn-secondary" onClick={resetSession} disabled={isConnecting || isLive}>
                  Clear
                </button>
              </div>
            </div>
            {errorMsg && <div className="error-banner">{errorMsg}</div>}
            {isLive && (
              <>
                <div className="speaker-toggle-row">
                  <span className="form-label" style={{ margin: 0 }}>
                    Who is speaking now?
                  </span>
                  <div className="speaker-pills">
                    <button
                      className={"speaker-pill" + (currentSpeaker === "doctor" ? " speaker-pill-active" : "")}
                      style={
                        currentSpeaker === "doctor"
                          ? { background: "#1d4ed8", color: "#fff", borderColor: "#1d4ed8" }
                          : {}
                      }
                      onClick={() => setCurrentSpeaker("doctor")}
                    >
                      🩺 Doctor
                    </button>
                    <button
                      className={"speaker-pill" + (currentSpeaker === "patient" ? " speaker-pill-active" : "")}
                      style={
                        currentSpeaker === "patient"
                          ? { background: "#7c3aed", color: "#fff", borderColor: "#7c3aed" }
                          : {}
                      }
                      onClick={() => setCurrentSpeaker("patient")}
                    >
                      👤 Patient
                    </button>
                  </div>
                </div>
                <div className="live-strip">
                  <span className="caption-label">Live:</span>
                  <span className="live-text">{userCaption !== "—" ? userCaption : "…listening…"}</span>
                </div>
              </>
            )}
          </div>
          <div className="listen-cols">
            <div className="panel panel-scroll" style={{ borderTop: "3px solid #1d4ed8" }}>
              <div className="panel-header" style={{ color: "#1d4ed8" }}>
                🩺 Doctor Transcript
              </div>
              <div className="log-scroll">
                {doctorLines.length === 0 ? (
                  <div className="log-empty">
                    Doctor speech will appear here.
                    <br />
                    Toggle &quot;Doctor&quot; before speaking.
                  </div>
                ) : (
                  doctorLines.map((m, i) => (
                    <div key={i} className="transcript-row transcript-doctor">
                      <div className="msg-text">{m.text}</div>
                    </div>
                  ))
                )}
              </div>
            </div>
            <div className="panel panel-scroll" style={{ borderTop: "3px solid #7c3aed" }}>
              <div className="panel-header" style={{ color: "#7c3aed" }}>
                👤 Patient Transcript
              </div>
              <div className="log-scroll">
                {patientLines.length === 0 ? (
                  <div className="log-empty">
                    Patient speech will appear here.
                    <br />
                    Toggle &quot;Patient&quot; before speaking.
                  </div>
                ) : (
                  patientLines.map((m, i) => (
                    <div key={i} className="transcript-row transcript-patient">
                      <div className="msg-text">{m.text}</div>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
          <div className="panel" style={{ flexDirection: "row", alignItems: "center", gap: 14, padding: "12px 14px" }}>
            <button
              className="btn-primary"
              style={{ background: activeMode.color }}
              onClick={handleGenerateSummary}
              disabled={summaryLoading || !hasContent}
            >
              {summaryLoading ? "Generating…" : "Generate Clinical Summary"}
            </button>
            {clinicalSummary && (
              <span style={{ fontSize: 12, color: "#16a34a", fontWeight: 700 }}>
                ✓ Summary ready — see Visit Log
              </span>
            )}
          </div>
        </div>
        {visitLogPanel}
      </div>
    );
  };

  const renderDoctor = () => (
    <div style={{ maxWidth: 640, height: "100%" }}>
      {/* Capped to the view so a short window scrolls the panel instead of cutting it off. */}
      <div className="panel panel-scroll" style={{ maxHeight: "100%" }}>
        <div className="panel-header">Visit Log</div>

        <label className="form-label patient-id-field">Patient ID</label>
        <input
          className="form-input patient-id-field"
          type="number"
          placeholder="e.g. 132"
          value={patientIdInput}
          disabled={isLive || isConnecting}
          onChange={(e) => setPatientIdInput(e.target.value)}
        />

        <label className="form-label">Date of visit</label>
        <input
          className="form-input"
          type="date"
          value={visitDate}
          onChange={(e) => setVisitDate(e.target.value)}
        />

        <div style={{ display: "flex", gap: 8 }}>
          <div style={{ flex: 1 }}>
            <label className="form-label">Start</label>
            <input
              className="form-input"
              type="time"
              value={startTime}
              onChange={(e) => setStartTime(e.target.value)}
            />
          </div>
          <div style={{ flex: 1 }}>
            <label className="form-label">End</label>
            <input
              className="form-input"
              type="time"
              value={endTime}
              onChange={(e) => setEndTime(e.target.value)}
            />
          </div>
        </div>

        <label className="form-label">Reason for visit</label>
        <input
          className="form-input"
          type="text"
          value={reasonForVisit}
          onChange={(e) => setReasonForVisit(e.target.value)}
        />

        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginTop: 6 }}>
          <label className="form-label">Observations</label>
          <MicButton
                    scope={dictationScope}
            className="dictate-btn"
            title="Click to dictate"
            onUnsupported={dictationUnsupported}
            onResult={appendDictation(setClinicalSummary)}
          />
        </div>
        <textarea
          className="form-textarea"
          rows={9}
          value={clinicalSummary}
          onChange={(e) => setClinicalSummary(e.target.value)}
          placeholder="Type or click the mic to dictate observations…"
        />

        <button
          className="btn-primary"
          style={{ background: "#16a34a", marginTop: 4 }}
          onClick={handleSaveVisit}
          disabled={saveLoading}
        >
          {saveLoading ? "Saving…" : "Save to Record"}
        </button>
        <div className="form-hint">Saves observations to healthcare_records.</div>
      </div>
    </div>
  );

  return (
    <div className="app-shell">
      <ReasoningDetailModal
        open={chartModalOpen}
        title="EHR Chart — AI context"
        wide
        onClose={() => setChartModalOpen(false)}
      >
        <ChartDetailContent chart={chartContext} />
      </ReasoningDetailModal>

      <header className="app-header">
        <div className="header-brand">
          <div className="header-logo">
            <span style={{ color: "#fff", fontWeight: 900 }}>e</span>
            <span style={{ color: "#93c5fd", fontWeight: 900 }}>Hospital</span>
          </div>
          <div className="header-sep" />
          <span className="header-title">Clinical AI Assistant</span>
        </div>
        <div className="header-right">
          <div className={"hdr-dot " + (isLive ? "hdr-dot-live" : isConnecting ? "hdr-dot-connecting" : "hdr-dot-idle")} />
          <span className="hdr-status-text">{isLive ? "Session Live" : isConnecting ? "Connecting…" : "Ready"}</span>
          {login?.name && <span className="hdr-user">{login.name}</span>}
        </div>
      </header>

      <nav className="round-bar">
        <span className="round-bar-label">Visit</span>
        {VISIT_ROUNDS.map((r) => (
          <button
            key={r.key}
            type="button"
            className={"round-tab" + (visitRound === r.key ? " round-tab-active" : "")}
            onClick={() => handleVisitRoundChange(r.key)}
            disabled={isLive || isConnecting}
            title={isLive ? "End the session first to switch visits" : r.desc}
          >
            <span className="round-tab-title">{r.label}</span>
            <span className="round-tab-sub">{r.desc}</span>
          </button>
        ))}
      </nav>

      <nav className="mode-bar">
        {MODES.map((m) => (
          <button
            key={m.key}
            className={"mode-tab" + (!ordersOpen && mode === m.key ? " mode-tab-active" : "")}
            style={!ordersOpen && mode === m.key ? { "--tc": m.color, "--tb": m.lightBg } : {}}
            onClick={() => handleModeChange(m.key)}
            disabled={(isLive || isConnecting) && !ordersOpen}
            title={isLive && !ordersOpen ? "End the session first to switch modes" : ""}
          >
            <div className="mode-tab-title">{m.label}</div>
            <div className="mode-tab-sub">{m.desc}</div>
          </button>
        ))}
        {ordersAllowed && (
          <button
            className={"mode-tab" + (ordersOpen ? " mode-tab-active" : "")}
            style={ordersOpen ? { "--tc": ORDERS_TAB.color, "--tb": ORDERS_TAB.lightBg } : {}}
            onClick={() => setOrdersOpen(true)}
          >
            <div className="mode-tab-title">{ORDERS_TAB.label}</div>
            <div className="mode-tab-sub">{ORDERS_TAB.desc}</div>
          </button>
        )}
      </nav>

      <main className="app-main">
        {ordersAllowed && (
          <div style={{ display: ordersOpen ? "block" : "none", height: "100%" }}>
            <OrdersTab chart={chartContext} login={login} transcript={mode === "listen" ? buildTranscriptFromHistory(history) : ""} transcriptPatientId={sessionOwner || ""} onAssignTranscript={setSessionOwner} />
          </div>
        )}
        {/* While locked, only the Patient ID field of the view stays visible. */}
        <div className={lock ? "session-view session-locked" : "session-view"}>
          {!ordersOpen && mode === "patient" && renderPatient()}
          {!ordersOpen && mode === "listen" && renderListen()}
          {!ordersOpen && mode === "doctor" && renderDoctor()}
        </div>
        {lock && !ordersOpen && (
          <SessionLockNotice
            lock={lock}
            owner={sessionOwner}
            selected={String(patientIdInput || "").trim()}
            onReturn={returnToSessionPatient}
            onAssign={() => setSessionOwner(String(patientIdInput || "").trim())}
            onDiscard={discardSession}
          />
        )}
      </main>

      <audio ref={remoteAudioRef} autoPlay playsInline />
      {snackOpen && (
        <div className="snackbar" onClick={() => setSnackOpen(false)}>
          {snackMsg}
          <button className="snack-close">×</button>
        </div>
      )}
      <style>{CSS}</style>
    </div>
  );
}

const CSS = `
*, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }
body { background: #f0f4f8; }
.app-shell { min-height: 100vh; height: 100vh; display: flex; flex-direction: column; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "Inter", sans-serif; color: #0f172a; background: #f0f4f8; overflow: hidden; }

.app-header { flex-shrink: 0; height: 52px; background: #1e3a8a; display: flex; align-items: center; justify-content: space-between; padding: 0 20px; box-shadow: 0 2px 8px rgba(30,58,138,0.35); }
.header-brand { display: flex; align-items: center; gap: 14px; }
.header-logo { background: rgba(255,255,255,0.15); border-radius: 7px; padding: 3px 10px; font-size: 15px; letter-spacing: -0.3px; }
.header-sep { width: 1px; height: 18px; background: rgba(255,255,255,0.18); }
.header-title { color: #bfdbfe; font-size: 14px; font-weight: 600; }
.header-right { display: flex; align-items: center; gap: 10px; }
.hdr-dot { width: 8px; height: 8px; border-radius: 50%; flex-shrink: 0; }
.hdr-dot-live { background: #22c55e; box-shadow: 0 0 8px #22c55e; animation: blink 1.6s ease-in-out infinite; }
.hdr-dot-connecting { background: #f59e0b; animation: blink 0.8s ease-in-out infinite; }
.hdr-dot-idle { background: #64748b; }
.hdr-status-text { color: #bfdbfe; font-size: 12px; font-weight: 500; }
.hdr-user { color: #93c5fd; font-size: 12px; margin-left: 6px; }
@keyframes blink { 0%,100%{ opacity:1 } 50%{ opacity:0.35 } }

.round-bar { flex-shrink: 0; display: flex; align-items: center; gap: 10px; background: #f8fafc; border-bottom: 1px solid #e2e8f0; padding: 8px 16px; }
.round-bar-label { font-size: 11px; font-weight: 700; color: #64748b; text-transform: uppercase; letter-spacing: 0.05em; margin-right: 4px; }
.round-tab { display: flex; flex-direction: column; align-items: flex-start; gap: 1px; padding: 8px 14px; border: 1px solid #e2e8f0; border-radius: 8px; background: #fff; cursor: pointer; transition: all 0.12s; min-width: 140px; }
.round-tab:hover:not(:disabled) { border-color: #93c5fd; background: #f8fafc; }
.round-tab:disabled { opacity: 0.55; cursor: not-allowed; }
.round-tab-active { border-color: #1d4ed8; background: #eff6ff; box-shadow: 0 0 0 1px #1d4ed8; }
.round-tab-title { font-size: 13px; font-weight: 700; color: #0f172a; }
.round-tab-sub { font-size: 10px; color: #64748b; line-height: 1.3; }
.round-tab-active .round-tab-title { color: #1d4ed8; }
.mode-bar { flex-shrink: 0; display: flex; background: #fff; border-bottom: 1px solid #e2e8f0; padding: 0 20px; }
.mode-tab { padding: 12px 22px; border: none; background: none; cursor: pointer; border-bottom: 3px solid transparent; margin-bottom: -1px; text-align: left; transition: background 0.12s; border-right: 1px solid #f1f5f9; }
.mode-tab:hover:not(:disabled) { background: #f8fafc; }
.mode-tab:disabled { opacity: 0.45; cursor: not-allowed; }
.mode-tab-active { border-bottom-color: var(--tc); background: var(--tb) !important; }
.mode-tab-title { font-size: 13px; font-weight: 700; color: #1e293b; line-height: 1.3; }
.mode-tab-active .mode-tab-title { color: var(--tc); }
.mode-tab-sub { font-size: 11px; color: #94a3b8; margin-top: 1px; white-space: nowrap; }

.app-main { flex: 1; padding: 14px 18px; overflow: hidden; min-height: 0; position: relative; }
.session-view { height: 100%; min-height: 0; }
.session-locked, .session-locked * { visibility: hidden; }
.session-locked .patient-id-field { visibility: visible; }
.session-lock-notice { position: absolute; z-index: 20; left: 50%; bottom: 24px; transform: translateX(-50%); width: min(440px, calc(100% - 32px)); display: flex; flex-direction: column; gap: 10px; padding: 18px; background: #fff; border: 2px solid #f59e0b; border-radius: 12px; box-shadow: 0 20px 50px rgba(15, 23, 42, 0.22); font-size: 13px; }
.patient-layout { display: flex; flex-direction: column; height: 100%; min-height: 0; gap: 10px; }
.patient-grid { flex: 1 1 0; min-height: 0; }
.grid-3col { display: grid; grid-template-columns: 300px minmax(0,1fr) 330px; gap: 14px; height: 100%; }
.grid-2col { display: grid; grid-template-columns: 300px minmax(0,1fr); gap: 14px; height: 100%; }
.grid-listen-outer { display: grid; grid-template-columns: minmax(0,1fr) 290px; gap: 14px; height: 100%; }
.grid-listen-inner { display: grid; grid-template-rows: auto 1fr auto; gap: 14px; min-height: 0; }
.listen-cols { display: grid; grid-template-columns: 1fr 1fr; gap: 14px; min-height: 0; }
.right-col-stack { display: flex; flex-direction: column; gap: 14px; overflow: hidden; min-height: 0; height: 100%; }
.right-col-review-active { gap: 10px; }
.right-col-review-active .visit-log-panel { flex: 1 1 0; min-height: 0; }
.visit-log-panel { flex: 1 1 0; min-height: 0; display: flex; flex-direction: column; overflow: hidden; }
.visit-log-scroll { flex: 1 1 0; min-height: 0; overflow-y: auto; display: flex; flex-direction: column; gap: 10px; padding-right: 2px; }
.visit-log-footer {
  flex-shrink: 0; border-top: 1px solid #f1f5f9; padding-top: 10px; margin-top: 4px;
  display: flex; flex-direction: column; gap: 6px;
}
.visit-log-compact .visit-log-expandable { display: none; }
.visit-log-compact .chart-snapshot .form-label { display: none; }
.visit-log-compact .chart-snapshot { margin-bottom: 0; }
.visit-log-compact .chart-snapshot-ok { margin-top: 2px; font-size: 10px; }
.review-complete-banner {
  display: flex; align-items: center; justify-content: space-between; gap: 10px;
  background: #f5f3ff; border: 1px solid #e9d5ff; border-radius: 8px; padding: 10px 12px;
}
.review-complete-title { font-size: 12px; font-weight: 800; color: #5b21b6; }
.visit-log-save-btn { background: #16a34a; width: 100%; }
.patient-closing-box {
  background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 10px 12px;
}
.patient-closing-text { margin: 0; font-size: 12px; color: #334155; line-height: 1.5; }

.review-dock {
  flex-shrink: 0; background: #fff; border-radius: 12px; border: 1px solid #e2e8f0;
  border-top: 3px solid #7c3aed; box-shadow: 0 1px 4px rgba(0,0,0,0.06);
  display: flex; flex-direction: column; overflow: hidden;
}
.review-dock-open { height: min(46vh, 440px); max-height: min(46vh, 440px); }
.review-dock-collapsed { height: auto; }
.review-sheet-header {
  flex-shrink: 0; display: flex; align-items: flex-start; justify-content: space-between; gap: 12px;
  padding: 12px 18px 10px; border-bottom: 1px solid #f1f5f9;
}
.review-sheet-title { font-size: 14px; font-weight: 800; color: #1e293b; }
.review-sheet-collapse-btn { padding: 6px 12px; font-size: 12px; flex-shrink: 0; }
.review-sheet-body {
  flex: 1 1 0; min-height: 0; overflow-y: auto; overflow-x: hidden;
  padding: 12px 18px 16px; display: flex; flex-direction: column; gap: 12px;
  -webkit-overflow-scrolling: touch;
}
.review-sheet-body > * { flex-shrink: 0; }
.review-notes-block { flex-shrink: 0; width: 100%; }
.review-notes-textarea { min-height: 96px; max-height: 160px; }
.review-sheet-submit { align-self: flex-start; }
.review-sheet-collapsed-row {
  display: flex; align-items: center; justify-content: space-between; gap: 12px;
  padding: 10px 18px; height: 64px;
}
.review-sheet-collapsed-main {
  flex: 1; min-width: 0; background: none; border: none; cursor: pointer; text-align: left; font-family: inherit; padding: 0;
}
.review-sheet-collapsed-title { display: block; font-size: 13px; font-weight: 800; color: #1e293b; }
.review-sheet-collapsed-meta { display: block; font-size: 12px; color: #64748b; margin-top: 2px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }

.reasoning-panel-wrap { display: flex; flex-direction: column; gap: 10px; }
.reasoning-panel-head { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; }
.reasoning-panel-badges { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.reasoning-cards { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 10px; }
.reasoning-card {
  background: #faf5ff; border: 1px solid #e9d5ff; border-radius: 10px; padding: 10px 12px;
  display: flex; flex-direction: column; gap: 6px; min-height: 120px;
}
.reasoning-card-paragraph { margin: 0; font-size: 13px; color: #1e293b; line-height: 1.55; }
.reasoning-card-alert { background: #fef2f2; border-color: #fecaca; }
.reasoning-card-ok { background: #f0fdf4; border-color: #bbf7d0; }
.reasoning-card-title { font-size: 10px; font-weight: 800; text-transform: uppercase; letter-spacing: 0.05em; color: #7c3aed; }
.reasoning-card-alert .reasoning-card-title { color: #dc2626; }
.reasoning-card-ok .reasoning-card-title { color: #16a34a; }
.reasoning-card-blurb { margin: 0; font-size: 12px; color: #334155; line-height: 1.5; flex: 1; white-space: pre-line; }
.reasoning-card-more {
  align-self: flex-start; background: none; border: none; padding: 0; font-size: 11px; font-weight: 700;
  color: #7c3aed; cursor: pointer; font-family: inherit; margin-top: 4px;
}
.reasoning-card-more:hover { text-decoration: underline; }

.reasoning-modal-backdrop {
  position: fixed; inset: 0; z-index: 1200; background: rgba(15, 23, 42, 0.45);
  display: flex; align-items: center; justify-content: center; padding: 20px;
}
.reasoning-modal {
  width: min(520px, 100%); max-height: min(80vh, 640px); background: #fff; border-radius: 14px;
  border: 1px solid #e2e8f0; box-shadow: 0 20px 50px rgba(15, 23, 42, 0.22);
  display: flex; flex-direction: column; overflow: hidden;
}
.reasoning-modal-wide {
  width: min(680px, 100%); max-height: min(88vh, 820px);
}
.reasoning-modal-header {
  display: flex; align-items: center; justify-content: space-between; gap: 12px;
  padding: 14px 16px; border-bottom: 1px solid #f1f5f9; flex-shrink: 0;
}
.reasoning-modal-title { margin: 0; font-size: 15px; font-weight: 800; color: #1e293b; }
.reasoning-modal-close {
  background: #f1f5f9; border: none; border-radius: 8px; width: 32px; height: 32px;
  font-size: 20px; line-height: 1; cursor: pointer; color: #64748b; flex-shrink: 0;
}
.reasoning-modal-close:hover { background: #e2e8f0; color: #1e293b; }
.reasoning-modal-body {
  padding: 14px 16px 18px; overflow-y: auto; display: flex; flex-direction: column; gap: 12px;
}
.reasoning-modal-lead { margin: 0; font-size: 13px; color: #475569; line-height: 1.5; }
.reasoning-modal-section-label {
  font-size: 10px; font-weight: 800; text-transform: uppercase; letter-spacing: 0.05em;
  color: #7c3aed; margin-top: 4px;
}
.reasoning-modal-list { margin-top: 0; }
.reasoning-modal-footnote { margin: 0; font-size: 11px; color: #94a3b8; font-style: italic; }

.chart-snapshot-header {
  display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap;
  margin-bottom: 4px;
}
.chart-view-full-btn {
  background: none; border: none; padding: 0; font-size: 11px; font-weight: 700;
  color: #1d4ed8; cursor: pointer; font-family: inherit; white-space: nowrap;
}
.chart-view-full-btn:hover:not(:disabled) { text-decoration: underline; }
.chart-view-full-btn:disabled { color: #94a3b8; cursor: not-allowed; }
.chart-review-strip {
  display: flex; align-items: flex-start; justify-content: space-between; gap: 12px;
  padding: 10px 12px; margin-bottom: 10px; background: #f8fafc; border: 1px solid #e2e8f0;
  border-radius: 10px;
}
.chart-detail-section { display: flex; flex-direction: column; gap: 6px; }
.chart-detail-section-title {
  font-size: 10px; font-weight: 800; text-transform: uppercase; letter-spacing: 0.05em;
  color: #1e3a8a; margin: 0;
}
.chart-detail-section-body { display: flex; flex-direction: column; gap: 6px; }
.chart-detail-item {
  font-size: 12px; color: #334155; line-height: 1.5; padding: 8px 10px;
  background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px;
}
.chart-detail-item-flag {
  background: #fffbeb; border-color: #fde68a; color: #92400e;
}
.chart-detail-muted { color: #64748b; font-size: 11px; }
.chart-detail-empty { margin: 0; font-size: 12px; color: #94a3b8; font-style: italic; }

.panel { background: #fff; border-radius: 12px; border: 1px solid #e2e8f0; box-shadow: 0 1px 4px rgba(0,0,0,0.06); padding: 14px; display: flex; flex-direction: column; gap: 10px; overflow: hidden; }
.panel-scroll { overflow-y: auto; }
.panel-voice-area { align-items: center; justify-content: center; gap: 12px; }
.panel-header { font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.06em; color: #475569; flex-shrink: 0; }

.orb { width: 148px; height: 148px; border-radius: 50%; border: 1px solid rgba(255,255,255,0.5); flex-shrink: 0; }
@keyframes orbPulse { 0%,100%{transform:scale(1);filter:brightness(1)} 50%{transform:scale(1.05);filter:brightness(1.15)} }
@keyframes orbWobble { 0%,100%{transform:scale(1) rotate(0deg)} 25%{transform:scale(1.025) rotate(-0.5deg)} 75%{transform:scale(1.025) rotate(0.5deg)} }
.orb-pulse { animation: orbPulse 1.4s ease-in-out infinite; }
.orb-wobble { animation: orbWobble 1.1s ease-in-out infinite; }
.orb-error { filter: hue-rotate(150deg) brightness(0.75); }

.status-badge { font-size: 12px; color: #64748b; font-weight: 500; }
.error-banner { background: #fef2f2; border: 1px solid #fecaca; border-radius: 8px; padding: 8px 12px; color: #dc2626; font-size: 12px; width: 100%; text-align: center; }
.caption-block { background: #f8fafc; border: 1px solid #e2e8f0; border-left-width: 3px; border-radius: 8px; padding: 10px 12px; width: 100%; }
.caption-label { font-size: 10px; color: #94a3b8; font-weight: 700; text-transform: uppercase; letter-spacing: 0.05em; margin-bottom: 4px; }
.caption-text { font-size: 13px; color: #1e293b; line-height: 1.45; white-space: pre-wrap; }

.btn-row { display: flex; gap: 8px; flex-wrap: wrap; justify-content: center; margin-top: 2px; }
.btn-primary { background: #1d4ed8; color: #fff; border: none; border-radius: 8px; padding: 9px 18px; font-size: 13px; font-weight: 700; cursor: pointer; transition: filter 0.12s, transform 0.1s; }
.btn-primary:hover:not(:disabled) { filter: brightness(1.1); transform: translateY(-1px); }
.btn-primary:disabled { opacity: 0.5; cursor: not-allowed; transform: none; }
.recommendation-delivered-banner { background: #f0fdf4; border-color: #bbf7d0; color: #166534; }
.handoff-clinician-banner {
  width: 100%; font-size: 12px; line-height: 1.45; color: #1e3a8a;
  background: #eff6ff; border: 1px solid #bfdbfe; border-radius: 8px; padding: 10px 12px;
}
.handoff-clinician-banner em { font-style: normal; font-weight: 700; }
.btn-secondary { background: #f1f5f9; color: #475569; border: 1px solid #e2e8f0; border-radius: 8px; padding: 9px 14px; font-size: 13px; font-weight: 600; cursor: pointer; }
.btn-secondary:hover:not(:disabled) { background: #e2e8f0; }
.btn-secondary:disabled { opacity: 0.5; cursor: not-allowed; }
.btn-outline { background: transparent; border-radius: 8px; padding: 8px 14px; font-size: 13px; font-weight: 600; cursor: pointer; width: 100%; border: 1px solid #1d4ed8; }
.btn-outline:hover:not(:disabled) { background: #eff6ff; }
.btn-outline:disabled { opacity: 0.5; cursor: not-allowed; }

.log-scroll { flex: 1; overflow-y: auto; display: flex; flex-direction: column; gap: 8px; padding-right: 2px; min-height: 0; }
.log-empty { color: #94a3b8; font-size: 12px; padding: 18px; border: 1px dashed #e2e8f0; border-radius: 8px; text-align: center; line-height: 1.6; }
.msg { border-radius: 8px; padding: 9px 11px; }
.msg-who { font-size: 10px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.05em; margin-bottom: 3px; }
.msg-text { font-size: 13px; line-height: 1.45; color: #1e293b; white-space: pre-wrap; }
.msg-ai { background: #eff6ff; border: 1px solid #bfdbfe; }
.msg-ai .msg-who { color: #1d4ed8; }
.msg-patient { background: #f5f3ff; border: 1px solid #ddd6fe; }
.msg-patient .msg-who { color: #7c3aed; }
.msg-doctor { background: #f0fdf4; border: 1px solid #bbf7d0; }
.msg-doctor .msg-who { color: #16a34a; }
.msg-system { background: #f8fafc; border: 1px solid #e2e8f0; }
.msg-system span { font-size: 11px; color: #94a3b8; font-style: italic; }

.form-label { font-size: 11px; font-weight: 600; color: #64748b; letter-spacing: 0.03em; }
.form-hint  { font-size: 11px; color: #9ca3af; }
.form-input { background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 6px; padding: 7px 10px; font-size: 13px; color: #0f172a; width: 100%; outline: none; font-family: inherit; }
.form-input:focus { border-color: #93c5fd; box-shadow: 0 0 0 2px rgba(147,197,253,0.25); }
.form-textarea { background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 6px; padding: 8px 10px; font-size: 13px; color: #0f172a; width: 100%; resize: vertical; outline: none; font-family: inherit; line-height: 1.45; }
.form-textarea:focus { border-color: #93c5fd; box-shadow: 0 0 0 2px rgba(147,197,253,0.25); }

.chart-snapshot { background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 10px; display: flex; flex-direction: column; gap: 4px; }
.chart-snapshot-name { font-size: 13px; font-weight: 700; color: #0f172a; }
.chart-snapshot-error { font-size: 11px; color: #dc2626; }
.chart-snapshot-ok { font-size: 11px; color: #16a34a; font-weight: 600; }

.dictate-btn { background: #f1f5f9; border: 1px solid #e2e8f0; border-radius: 6px; padding: 3px 10px; font-size: 11px; font-weight: 700; cursor: pointer; color: #475569; transition: background 0.12s; white-space: nowrap; }
.dictate-btn:hover:not(:disabled) { background: #dbeafe; border-color: #93c5fd; color: #1d4ed8; }
.dictate-btn:disabled, .dictate-btn.mic-btn-active { opacity: 0.6; cursor: not-allowed; }
.dictate-btn.mic-btn-active { background: #fef2f2; border-color: #fecaca; color: #dc2626; opacity: 1; }

.listen-controls-panel { flex-direction: column; gap: 10px; }
.listen-top-row { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 10px; }
.record-dot { width: 10px; height: 10px; border-radius: 50%; background: #94a3b8; flex-shrink: 0; }
.record-dot-live { background: #ef4444; box-shadow: 0 0 8px #ef4444; animation: blink 0.7s ease-in-out infinite; }
.speaker-toggle-row { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; }
.speaker-pills { display: flex; gap: 8px; }
.speaker-pill { border: 1px solid #e2e8f0; background: #f1f5f9; color: #475569; border-radius: 20px; padding: 6px 16px; font-size: 12px; font-weight: 700; cursor: pointer; transition: all 0.15s; }
.speaker-pill:hover { background: #e2e8f0; }
.live-strip { display: flex; align-items: center; gap: 8px; background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 8px 12px; font-size: 13px; }
.live-text { color: #1e293b; font-style: italic; flex: 1; }
.transcript-row { border-radius: 7px; padding: 8px 10px; margin-bottom: 6px; }
.transcript-doctor { background: #eff6ff; border-left: 3px solid #1d4ed8; }
.transcript-patient { background: #f5f3ff; border-left: 3px solid #7c3aed; }

.verdict-row { display: flex; gap: 8px; flex-wrap: wrap; }
.verdict-btn { flex: 1; min-width: 72px; border: 1px solid #e2e8f0; background: #f8fafc; color: #374151; border-radius: 8px; padding: 8px 6px; font-size: 12px; font-weight: 700; cursor: pointer; transition: all 0.15s; text-align: center; font-family: inherit; }
.verdict-btn:hover:not(:disabled) { background: #f1f5f9; }
.verdict-btn:disabled { opacity: 0.6; cursor: not-allowed; }
.ai-rec-box { background: #eff6ff; border: 1px solid #bfdbfe; border-radius: 8px; padding: 10px 12px; max-height: 180px; overflow-y: auto; }
.round1-doctor-review { border-top: 3px solid #7c3aed; gap: 10px; flex-shrink: 0; }

.review-disposition-pill { display: inline-block; font-size: 10px; font-weight: 700; border-radius: 20px; padding: 3px 10px; width: fit-content; }
.review-disposition-home { background: #f0fdf4; color: #16a34a; border: 1px solid #bbf7d0; }
.review-disposition-meds { background: #eff6ff; color: #1d4ed8; border: 1px solid #bfdbfe; }
.review-disposition-refer { background: #fef2f2; color: #dc2626; border: 1px solid #fecaca; }
.disposition-pill-row { display: flex; gap: 6px; flex-wrap: wrap; }
.disposition-pill-muted { opacity: 0.45; }
.disposition-pill-ai { opacity: 1; box-shadow: 0 0 0 2px #7c3aed; }
.disposition-pill-row-select .review-disposition-pill { cursor: pointer; font-family: inherit; }
.disposition-pill-selected { opacity: 1; box-shadow: 0 0 0 2px #7c3aed; }
.review-stars { display: flex; gap: 2px; }
.review-star { background: none; border: none; font-size: 22px; line-height: 1; cursor: pointer; color: #e2e8f0; padding: 0 2px; }
.review-star-on { color: #f59e0b; }
.doctor-review-expand-btn { flex-shrink: 0; padding: 5px 10px; font-size: 11px; }

.ai-rationale-confidence { display: inline-block; font-size: 10px; font-weight: 700; border-radius: 12px; padding: 2px 8px; width: fit-content; border: 1px solid; text-transform: capitalize; }
.ai-rationale-sublist { margin: 0; padding-left: 16px; font-size: 11px; color: #475569; line-height: 1.4; }
.ai-rationale-uncertainties { color: #b45309; }
.triage-agent-plan { padding-bottom: 6px; border-bottom: 1px solid #e9d5ff; margin-bottom: 4px; }
.triage-plan-detail { margin: 4px 0 0; font-size: 11px; color: #475569; line-height: 1.45; }

.snackbar { position: fixed; bottom: 20px; left: 50%; transform: translateX(-50%); background: #1e293b; color: #f1f5f9; padding: 11px 18px; border-radius: 8px; font-size: 13px; font-weight: 500; display: flex; align-items: center; gap: 12px; box-shadow: 0 4px 20px rgba(0,0,0,0.28); z-index: 9999; cursor: pointer; max-width: 440px; }
.snack-close { background: none; border: none; color: #94a3b8; cursor: pointer; font-size: 14px; }

.log-scroll::-webkit-scrollbar, .panel-scroll::-webkit-scrollbar, .right-col-stack::-webkit-scrollbar, .review-sheet-body::-webkit-scrollbar { width: 4px; }
.log-scroll::-webkit-scrollbar-thumb, .panel-scroll::-webkit-scrollbar-thumb, .right-col-stack::-webkit-scrollbar-thumb, .review-sheet-body::-webkit-scrollbar-thumb { background: #e2e8f0; border-radius: 2px; }

@media (max-width: 1100px) {
  .grid-3col, .grid-2col, .grid-listen-outer { grid-template-columns: 1fr; overflow-y: auto; height: auto; }
  .listen-cols { grid-template-columns: 1fr; }
  .app-shell, .app-main { overflow-y: auto; height: auto; }
  .reasoning-cards { grid-template-columns: 1fr; }
  .review-dock-open { height: min(55vh, 420px); max-height: min(55vh, 420px); }
}
`;
