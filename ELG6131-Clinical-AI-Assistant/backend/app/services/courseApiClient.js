const DEFAULT_BASE = "https://aetab8pjmb.us-east-1.awsapprunner.com";

function getBaseUrl() {
  return (process.env.COURSE_API_BASE_URL || DEFAULT_BASE).replace(/\/$/, "");
}

function useCourseApi() {
  const source = (process.env.DATA_SOURCE || "course_api").toLowerCase();
  return source === "course_api" || source === "ta_api" || source === "api";
}

async function parseJsonResponse(res) {
  const text = await res.text();
  let data;
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    throw new Error(text || `HTTP ${res.status}`);
  }
  if (!res.ok) {
    throw new Error(data.error || data.message || `HTTP ${res.status}`);
  }
  return data;
}

async function healthCheck() {
  const started = Date.now();
  const res = await fetch(`${getBaseUrl()}/`, { signal: AbortSignal.timeout(15000) });
  const data = await parseJsonResponse(res);
  return {
    status: data.status === "healthy" ? "ok" : "error",
    latencyMs: Date.now() - started,
    tables: data.tables?.length,
    message: data.message,
  };
}

async function getTableRow(table, id) {
  const res = await fetch(`${getBaseUrl()}/table/${encodeURIComponent(table)}/${encodeURIComponent(id)}`, {
    signal: AbortSignal.timeout(15000),
  });
  const data = await parseJsonResponse(res);
  if (data.error) return null;
  return data;
}

async function sqlSelect(sql, replacements = {}) {
  const res = await fetch(`${getBaseUrl()}/sql/select`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ sql, replacements }),
    signal: AbortSignal.timeout(20000),
  });
  const data = await parseJsonResponse(res);
  return data.data || [];
}

async function createTableRow(table, payload) {
  const res = await fetch(`${getBaseUrl()}/table/${encodeURIComponent(table)}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(20000),
  });
  return parseJsonResponse(res);
}

async function deleteTableRow(table, id) {
  const res = await fetch(
    `${getBaseUrl()}/table/${encodeURIComponent(table)}/${encodeURIComponent(id)}`,
    {
      method: "DELETE",
      signal: AbortSignal.timeout(20000),
    }
  );
  return parseJsonResponse(res);
}

module.exports = {
  useCourseApi,
  getBaseUrl,
  healthCheck,
  getTableRow,
  sqlSelect,
  createTableRow,
  deleteTableRow,
};
