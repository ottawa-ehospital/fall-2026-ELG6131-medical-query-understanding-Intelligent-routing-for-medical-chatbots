require("dotenv").config({ override: true });

const express = require("express");
const cors = require("cors");

const app = express();

// ─── CORS ─────────────────────────────────────────────────────────────────────
const allowedOrigins = [
  "http://localhost:3000",
  "http://localhost:5173",
];

app.use(
  cors({
    origin: (origin, callback) => {
      if (!origin || allowedOrigins.includes(origin)) {
        callback(null, true);
      } else {
        callback(new Error(`CORS: origin ${origin} not allowed`));
      }
    },
    credentials: true,
  })
);

// ─── Body parsers ──────────────────────────────────────────────────────────────
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// ─── Routes ───────────────────────────────────────────────────────────────────
const chatRoutes = require("./app/routes/chatRouter");
app.use("/api/chat", chatRoutes);

// ─── Proxy Course API table requests ───────────────────────────────────────────
const courseApi = require("./app/services/courseApiClient");

// The only tables and columns the browser may read.
const DESTINATION_COLUMNS = ["name", "email", "phone_number", "address"];
const READABLE_TABLES = new Map([
  ["pharmacy_registration", ["pharmacy_id", ...DESTINATION_COLUMNS]],
  ["lab_registration", ["lab_id", ...DESTINATION_COLUMNS]],
  ["medicines", ["name"]],
  ["doctors_registration", ["doctor_id", "name", "address", "license_number"]],
]);

app.get("/api/table/:tableName", async (req, res) => {
  const { tableName } = req.params;
  const columns = READABLE_TABLES.get(tableName);
  if (!columns) {
    return res.status(404).json({ error: "Table not available" });
  }
  if (!courseApi.useCourseApi()) {
    return res.status(400).json({ error: "Only available with course_api data source" });
  }
  try {
    const baseUrl = courseApi.getBaseUrl();
    const response = await fetch(`${baseUrl}/table/${tableName}`, {
      signal: AbortSignal.timeout(15000),
    });
    const data = await response.json();
    if (!Array.isArray(data.data)) {
      return res.status(502).json({ error: `No rows returned for ${tableName}` });
    }
    res.json({
      data: data.data.map((row) => Object.fromEntries(columns.map((column) => [column, row[column]]))),
    });
  } catch (error) {
    console.error("Error fetching table:", error);
    res.status(500).json({ error: error.message });
  }
});

// ─── Health check ─────────────────────────────────────────────────────────────
app.get("/health", (_req, res) => res.json({ status: "ok" }));

app.get("/health/db", async (_req, res) => {
  const courseApi = require("./app/services/courseApiClient");
  const started = Date.now();

  if (courseApi.useCourseApi()) {
    try {
      const result = await courseApi.healthCheck();
      const statusCode = result.status === "ok" ? 200 : 503;
      return res.status(statusCode).json({
        ...result,
        dataSource: "course_api",
        baseUrl: courseApi.getBaseUrl(),
      });
    } catch (err) {
      return res.status(503).json({
        status: "error",
        latencyMs: Date.now() - started,
        dataSource: "course_api",
        baseUrl: courseApi.getBaseUrl(),
        message: err?.message,
      });
    }
  }

  const mysql = require("./app/models/dbConnection");
  try {
    const rows = await mysql.query("SELECT DATABASE() AS db, 1 AS ok");
    return res.json({
      status: "ok",
      latencyMs: Date.now() - started,
      dataSource: "mysql",
      database: rows[0]?.db,
    });
  } catch (err) {
    return res.status(503).json({
      status: "error",
      latencyMs: Date.now() - started,
      dataSource: "mysql",
      code: err?.code,
      message: err?.message,
      host: process.env.DB_HOST,
      database: process.env.DB_NAME,
    });
  }
});

// ─── Start ────────────────────────────────────────────────────────────────────
const PORT = process.env.PORT || 8080;
app.listen(PORT, () => {
  const courseApi = require("./app/services/courseApiClient");
  const dataSource = courseApi.useCourseApi() ? "course_api" : "mysql";
  console.log(`Server is running on port ${PORT}.`);
  console.log(`  Data:   ${dataSource}${courseApi.useCourseApi() ? ` (${courseApi.getBaseUrl()})` : ""}`);
  console.log(`  Health: http://localhost:${PORT}/health`);
  console.log(`  Chat:   http://localhost:${PORT}/api/chat/get-instructions?mode=doctor`);
});
