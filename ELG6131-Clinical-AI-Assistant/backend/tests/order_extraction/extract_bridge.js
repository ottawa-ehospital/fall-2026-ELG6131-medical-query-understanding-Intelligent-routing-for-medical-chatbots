// Runs extractOrderWithLLM for each request read as JSON on stdin, so the Python
// tests exercise the same extraction code the server uses.
const path = require("path");
require("dotenv").config({ path: path.join(__dirname, "../../.env"), override: true });
const { extractOrderWithLLM } = require("../../app/services/orderExtractor.js");

let input = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => (input += chunk));
process.stdin.on("end", async () => {
  const results = [];
  for (const { id, transcript, formType, exclude } of JSON.parse(input)) {
    try {
      const { orders } = await extractOrderWithLLM(transcript, formType, exclude);
      results.push({ id, orders });
    } catch (err) {
      results.push({ id, error: err.message });
    }
  }
  process.stdout.write(JSON.stringify(results));
});
