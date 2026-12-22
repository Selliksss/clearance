// Run every case against two subjects: one that behaves, and one carrying the
// defect that case names.
//
// A conformance case earns its place by discriminating. A case that passes
// everything grades nothing, so each one is reported as a pair, and the pair is
// what goes in the file.

import { mkdirSync, writeFileSync } from "node:fs";
import { createRail } from "./subject/rail.mjs";
import { createSubjectServer } from "./subject/server.mjs";
import { CASES, profileOf } from "./harness.mjs";

async function runAgainst(defects, caseDef, variant) {
  const profile = profileOf(caseDef);
  const rail = createRail();
  const subject = createSubjectServer({ defects, rail, variant });
  await subject.listen();
  try {
    const observed = await caseDef.run({ subject, rail, retryWith: variant, profile });
    return { defects, variant, observed, verdict: caseDef.judge(observed, profile) };
  } finally {
    await subject.close();
  }
}

const measurements = [];

for (const caseDef of CASES) {
  // A case names ONE defect - the one it exists for - and may catch others. The
  // named one is what `fails_the_defect_it_names` reads; the rest are reported
  // because an assertion no defect ever exercises is a description, not a test.
  const defects = caseDef.defects ?? [caseDef.defect];
  const runs = [];
  for (const variant of caseDef.variants) {
    const correct = await runAgainst([], caseDef, variant);
    const broken = await runAgainst([defects[0]], caseDef, variant);
    const also = [];
    for (const extra of defects.slice(1)) {
      const run = await runAgainst([extra], caseDef, variant);
      also.push({ defect: extra, pass: run.verdict.pass, outcome: run.verdict.outcome, checks: run.verdict.checks });
    }
    runs.push({
      variant,
      correct: { pass: correct.verdict.pass, outcome: correct.verdict.outcome, checks: correct.verdict.checks, observed: correct.observed },
      broken: { pass: broken.verdict.pass, outcome: broken.verdict.outcome, checks: broken.verdict.checks, observed: broken.observed },
      also,
    });
  }

  const discrimination = {
    passes_a_server_that_behaves: runs.every((r) => r.correct.pass),
    fails_the_defect_it_names: runs.some((r) => r.broken.outcome === "fail"),
    fails_every_defect_it_carries: runs.every((r) => r.also.every((a) => a.outcome === "fail")),
  };

  measurements.push({
    case: caseDef.case,
    defect: caseDef.defect,
    defects,
    discrimination,
    runs,
  });

  console.log(`\n${caseDef.case}`);
  for (const r of runs) {
    console.log(`  ${r.variant}`);
    console.log(`    behaves: ${r.correct.outcome.toUpperCase()}`);
    console.log(`    ${defects[0]}: ${r.broken.outcome === "fail" ? "FAIL" : r.broken.outcome.toUpperCase() + " (not caught)"}`);
    for (const a of r.also) {
      console.log(`    ${a.defect}: ${a.outcome === "fail" ? "FAIL" : a.outcome.toUpperCase() + " (not caught)"}`);
    }
    for (const c of r.correct.checks) if (!c.ok) console.log(`      correct failed: ${c.what}`);
    for (const c of r.broken.checks) if (!c.ok) console.log(`      broken failed: ${c.what}`);
    for (const a of r.also) for (const c of a.checks) if (!c.ok) console.log(`      ${a.defect} failed: ${c.what}`);
  }
  console.log(
    `  discrimination: ${discrimination.passes_a_server_that_behaves && discrimination.fails_the_defect_it_names && discrimination.fails_every_defect_it_carries ? "PASS" : "FAIL"}`,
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
  (m) =>
    m.discrimination.passes_a_server_that_behaves &&
    m.discrimination.fails_the_defect_it_names &&
    m.discrimination.fails_every_defect_it_carries,
);
console.log(`\nall cases discriminate: ${ok ? "PASS" : "FAIL"}`);
process.exitCode = ok ? 0 : 1;
