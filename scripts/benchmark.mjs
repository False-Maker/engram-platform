import autocannon from "../apps/gateway/node_modules/autocannon/autocannon.js";
import { writeFileSync } from "node:fs";

const BASE_URL = process.env.GATEWAY_URL ?? "http://127.0.0.1:3030";

function makeBody(instruction, hint) {
  return JSON.stringify({
    id: `bench_${Date.now()}_${hint}`,
    sessionId: `bench_session_${hint}`,
    instruction,
    taskTypeHint: hint,
    priority: "normal",
    requester: { source: "user" },
    inputArtifactIds: [],
    createdAt: new Date().toISOString()
  });
}

console.log("Benchmarking conversation tasks...");
const conversation = await autocannon({
  url: `${BASE_URL}/api/tasks`,
  method: "POST",
  headers: { "content-type": "application/json" },
  body: makeBody("What is 2+2?", "conversation"),
  connections: 1,
  duration: 15
});

console.log("Benchmarking analysis tasks...");
const analysis = await autocannon({
  url: `${BASE_URL}/api/tasks`,
  method: "POST",
  headers: { "content-type": "application/json" },
  body: makeBody("Analyze the risks of this approach.", "analysis"),
  connections: 1,
  duration: 15
});

const report = { conversation, analysis };
writeFileSync("benchmark-results.json", JSON.stringify(report, null, 2));

console.log("\n=== Conversation ===");
console.log(
  `  Mean: ${conversation.latency.mean}ms | P99: ${conversation.latency.p99}ms | RPS: ${conversation.requests.mean}`
);
console.log("\n=== Analysis ===");
console.log(
  `  Mean: ${analysis.latency.mean}ms | P99: ${analysis.latency.p99}ms | RPS: ${analysis.requests.mean}`
);
