// Run every case against two subjects: one that behaves, and one carrying the
// defect that case names.
//
// A conformance case earns its place by discriminating. A case that passes
// everything grades nothing, so each one is reported as a pair, and the pair is
// what goes in the file.

import { mkdirSync, writeFileSync } from "node:fs";
import { createRail } from "./subject/rail.mjs";
import { createSubjectServer } from "./subject/server.mjs";
import { CASES } from "./harness.mjs";

async function runAgainst(defects, caseDef, variant) {
  const rail = createRail();
  const subject = createSubjectServer({ defects, rail });
  await subject.listen();
  try {
    const observed = await caseDef.run({ subject, rail, retryWith: variant });
    return { defects, variant, observed, verdict: caseDef.judge(observed) };
  } finally {
    await subject.close();
  }
}

const measurements = [];

for (const caseDef of CASES) {
  const runs = [];
  for (const variant of caseDef.variants) {
    const correct = await runAgainst([], caseDef, variant);
    const broken = await runAgainst([caseDef.defect], caseDef, variant);
    runs.push({
      variant,
      correct: { pass: correct.verdict.pass, checks: correct.verdict.checks, observed: correct.observed },
      broken: { pass: broken.verdict.pass, checks: broken.verdict.checks, observed: broken.observed },
    });
  }

  const discrimination = {
    passes_a_server_that_behaves: runs.every((r) => r.correct.pass),
    fails_the_defect_it_names: runs.some((r) => !r.broken.pass),
  };

  measurements.push({
    case: caseDef.case,
    defect: caseDef.defect,
    discrimination,
    runs,
  });

  console.log(`\n${caseDef.case}`);
  for (const r of runs) {
    console.log(`  ${r.variant}`);
    console.log(`    behaves: ${r.correct.pass ? "PASS" : "FAIL"}`);
    console.log(`    ${caseDef.defect}: ${r.broken.pass ? "PASS (the case did not catch it)" : "FAIL"}`);
    for (const c of r.correct.checks) if (!c.ok) console.log(`      correct failed: ${c.what}`);
    for (const c of r.broken.checks) if (!c.ok) console.log(`      broken failed: ${c.what}`);
  }
  console.log(
    `  discrimination: ${discrimination.passes_a_server_that_behaves && discrimination.fails_the_defect_it_names ? "PASS" : "FAIL"}`,
  );
}

const summary = {
  set: "x402-recovery",
  measured_at: new Date().toISOString(),
  harness: "conformance/run.mjs",
  cases: measurements,
};

if (process.env.CONFORMANCE_WRITE) {
  mkdirSync(new URL("./measurements/", import.meta.url), { recursive: true });
  const url = new URL("./measurements/x402-recovery-control13.json", import.meta.url);
  writeFileSync(url, JSON.stringify(summary, null, 2) + "\n");
  console.log(`\nwrote ${url.pathname}`);
}

const ok = measurements.every(
  (m) => m.discrimination.passes_a_server_that_behaves && m.discrimination.fails_the_defect_it_names,
);
console.log(`\nall cases discriminate: ${ok ? "PASS" : "FAIL"}`);
process.exitCode = ok ? 0 : 1;
