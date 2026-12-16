# AI Triage — Clinical Reasoning Chatbot

Voice-driven clinical interview assistant for the E-Hospital / course EHR platform.

**Visit 1 (Initial Visit)** and **Visit 2 (Follow-up Visit)** are integrated in this repo (JavaScript + React). The Clinical Documentation Assistant team runs as a **separate, standalone** project and is not required for this deliverable.

---

## What it does

| Visit | Role | Outcome |
|-------|------|---------|
| **Visit 1** | Intake interview (patient/doctor modes) | Visit saved to `healthcare_records`; optional clinician feedback → `patient_feedback` |
| **Visit 2** | Follow-up with chart context (labs, wearables, prior triage) | Reasoning agent suggests discharge / treat / refer + plan; clinician reviews; visit + feedback saved |

Also includes: realtime voice (OpenAI Realtime via WebRTC), live transcripts, chart panel, visit log notes, AI clinical summary, and optional voice dictation for text fields.

Patient cases are **not** stored as static JSON files. For each selected `patient_id`, chart context is fetched from the course API and mapped into a structured patient-case JSON at runtime, then fused with the live interview transcript for Visit 2 reasoning.

---

## Stack

| Layer | Tech |
|-------|------|
| Frontend | React + Vite (`frontend/`) |
| Backend | Node.js + Express (`backend/`) |
| Data | Course TA API by default (`DATA_SOURCE=course_api`) |
| AI | OpenAI Realtime + `gpt-4o-mini` (reasoning / summaries) + `gpt-4.1` (order Auto-fill) |

---

## Prerequisites

- **Node.js 18+** (`node -v`)
- **npm** (comes with Node)
- An **OpenAI API key** with access to Realtime + chat completions (`gpt-4o-mini`)
- Two terminal windows (backend + frontend)
- A browser that can use the microphone on `http://localhost:3000`

Do **not** commit real `.env` files. Each person copies `.env.example` → `.env` and adds their own key.

---

## Quick start (clone → run)

From the repo root:

### 1 — Backend

```bash
cd backend
cp .env.example .env
```

Edit `backend/.env` and set at least:

```bash
OPENAI_API_KEY=sk-...your-key...
DATA_SOURCE=course_api
# COURSE_API_BASE_URL is optional; the code defaults to the course TA API
```

Then:

```bash
npm install
npm run dev
```

Backend should listen on **http://localhost:8080**.  
Quick check: open **http://localhost:8080/health** → should return `{"status":"ok"}`.

### 2 — Frontend (second terminal)

```bash
cd frontend
cp .env.example .env   # set VITE_GOOGLE_MAPS_API_KEY for the Orders map
npm install
npm run dev
```

Frontend should open on **http://localhost:3000** (redirects to `/clinical-reasoning`).  
Use `/login` if you need a doctor session for EHR saves.

Keep **both** terminals running while you use the app.

---

## Demo patients

These course patients have enough chart context for Visit 2 demos and evaluation:

| Patient ID | Name | Notes |
|------------|------|--------|
| `1` | Larry Gonzalez | Prior triage, labs/tests, ECG, medications |
| `20` | John Green | Lab-heavy chart |
| `9102` | LLM Demo Hypertension | Prior visit context, labs, vitals, wearables |
| `9103` | LLM Demo Sleep Deprived | Clinic vitals + wearable sleep signals |

---

## Environment

### Backend (`backend/.env`)

| Variable | Required | Description |
|----------|----------|-------------|
| `OPENAI_API_KEY` | ✅ | Realtime + chat completions access |
| `ORDER_EXTRACTION_MODEL` | | Model for order Auto-fill (default `gpt-4.1`) |
| `PORT` | | Default `8080` |
| `DATA_SOURCE` | | `course_api` (default) or `mysql` |
| `COURSE_API_BASE_URL` | | TA API base (when `course_api`) |
| `DB_*` | | MySQL settings (only if `DATA_SOURCE=mysql`) |

### Frontend (`frontend/.env`)

| Variable | Description |
|----------|-------------|
| `VITE_API_BASE` | Backend URL (default `http://localhost:8080`) |
| `VITE_CLINICAL_REASONING_API_BASE` | Alternate backend URL name (same default) |
| `VITE_GOOGLE_MAPS_API_KEY` | Destination map on the Orders tab (Maps JavaScript + Geocoding APIs) |
| `VITE_GOOGLE_MAPS_MAP_ID` | Optional Map ID for the destination map (defaults to `DEMO_MAP_ID`) |

---

## Project layout

```
AI triage/
├── backend/
│   ├── server.js
│   ├── app/routes/chatRouter.js
│   ├── app/services/          # chart, reasoning, visit/feedback saves
│   ├── prompts/               # role + reasoning prompts
│   └── scripts/               # optional evaluation harness
└── frontend/
    └── src/
        ├── components/        # e.g. MicButton
        ├── hooks/             # e.g. useVoiceDictation
        └── screens/ClinicalReasoning/
```

---

## Key API routes (`/api/chat`)

| Method | Path | Purpose |
|--------|------|---------|
| GET | `/realtime/client-secret` | Ephemeral OpenAI Realtime key |
| GET | `/get-instructions` | System prompt for current mode/visit |
| POST | `/realtime/sdp` | WebRTC SDP relay |
| GET | `/chart-context` | Patient chart for UI + prompts |
| POST | `/reasoning-agent` | Visit 2 disposition + plan |
| POST | `/round1-visit` | Save Visit 1 (+ feedback) |
| POST | `/triage-review` | Save Visit 2 + clinician feedback |
| POST | `/visit-log` | Save visit-log notes |
| POST | `/clinical-interview/summary` | Transcript → chart-style summary |

Audio is **not** proxied through the backend: after handshake, the browser talks to OpenAI over WebRTC.

---

## Prompt files

```
backend/prompts/
├── doctor_instructions.txt
├── listen_instructions.txt
├── patient_instructions.txt
├── patient_instructions_round1.txt
├── reasoning_agent_prompt.md
└── patient_recommendation_prompt.md
```

Instruction `.txt` files used by Realtime must be non-empty.

---

## Typical demo flow

1. Log in → open Clinical Reasoning dashboard.
2. **Visit 1:** enter a patient ID (e.g. `9103`) → interview → generate summary → Doctor Review → save.
3. **Visit 2:** same patient → follow-up with chart → run reasoning agent → review disposition/plan → save.
4. Optional: Visit Log notes via **Save Visit** (on Visit 1, skipped if Doctor Review already saved this session).

Saves go to the course EHR (`healthcare_records`, `patient_feedback`) via the TA API when `DATA_SOURCE=course_api`.

---

## Optional: evaluation harness

For controlled reliability / ablation runs (fixed transcripts, no UI):

```bash
cd backend
node scripts/evalHarness.js                 # full suite
node scripts/evalHarness.js --reliability-only
node scripts/evalHarness.js --ablation-only
```

Requires `OPENAI_API_KEY` and course API access. Results are written under `backend/scripts/eval_output/` (generated; not required to run the app).

---

## Optional: order Auto-fill accuracy

Runs synthetic transcripts through Auto-fill and compares each filled form with the expected one. Run it after changing an extraction prompt or the model.

```bash
cd backend
node scripts/evalOrderExtraction.js --runs=3
```

Requires `OPENAI_API_KEY`. Cases are in `backend/scripts/orderExtractionCases.js`.

---

## Notes

- Node **18+** recommended.
- Microphone requires `localhost` or HTTPS.
