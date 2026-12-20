// Run the dropped-connection case against both subjects, in both retry orders.
//
// A conformance case earns its place by discriminating: it must PASS a server
// that releases the key by the payment's outcome, and FAIL a server that
// releases it when the socket closes. A case that passes everything grades
// nothing. So the run reports all four, and the file records all four.

import { mkdirSync, writeFileSync } from "node:fs";
import { createRail } from "./subject/rail.mjs";
import { createSubjectServer } from "./subject/server.mjs";
import { droppedConnection, judge } from "./harness.mjs";

async function runAgainst(mode, retryWith) {
  const rail = createRail();
  const subject = createSubjectServer({ mode, rail });
  await subject.listen();
  try {
    const observed = await droppedConnection({ subject, rail, retryWith });
    return { mode, retryWith, observed, verdict: judge(observed) };
  } finally {
    await subject.close();
  }
}

const runs = [];
for (const mode of ["correct", "frees_on_disconnect"]) {
  for (const retryWith of ["same_payment", "fresh_signature"]) {
    runs.push(await runAgainst(mode, retryWith));
  }
}

const find = (mode, retryWith) => runs.find((r) => r.mode === mode && r.retryWith === retryWith);

const discrimination = {
  passes_correct_same_payment: find("correct", "same_payment").verdict.pass,
  passes_correct_fresh_signature: find("correct", "fresh_signature").verdict.pass,
  fails_frees_on_disconnect_fresh_signature: !find("frees_on_disconnect", "fresh_signature").verdict.pass,
};

const summary = {
  case: "dropped_connection_during_handler",
  measured_at: new Date().toISOString(),
  harness: "conformance/run.mjs",
  discrimination,
  runs: runs.map((r) => ({
    subject: r.mode,
    retryWith: r.retryWith,
    pass: r.verdict.pass,
    checks: r.verdict.checks,
    observed: r.observed,
  })),
};

if (process.env.CONFORMANCE_WRITE) {
  mkdirSync(new URL("./measurements/", import.meta.url), { recursive: true });
  const url = new URL("./measurements/dropped-connection.json", import.meta.url);
  writeFileSync(url, JSON.stringify(summary, null, 2) + "\n");
  console.log("wrote", url.pathname);
}

for (const r of runs) {
  console.log(`\n${r.mode} / retry with ${r.retryWith}: ${r.verdict.pass ? "PASS" : "FAIL"}`);
  for (const c of r.verdict.checks) console.log(`  ${c.ok ? "ok  " : "FAIL"} ${c.what}`);
  console.log(
    `  observed: charges=${r.observed.charges} handlerRuns=${r.observed.handlerRuns} settleCalls=${r.observed.settleCalls} retryStatus=${r.observed.retry.status} epoch=${r.observed.retry.epoch}`,
  );
}

const ok = discrimination.passes_correct_same_payment &&
  discrimination.passes_correct_fresh_signature &&
  discrimination.fails_frees_on_disconnect_fresh_signature;
console.log(`\ndiscrimination: ${ok ? "PASS" : "FAIL"} ${JSON.stringify(discrimination)}`);
process.exitCode = ok ? 0 : 1;
