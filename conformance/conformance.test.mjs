// Every case, as a test. Two things are asserted, and the second is the one that
// matters: the recorded measurement must still match what the code does.
//
// A measurement file that can drift from the harness is a claim, not a result.
// This test re-runs every case against both subjects on each run and fails if
// the recorded file no longer describes it - the same discipline the published
// vectors use elsewhere, so the numbers here cannot quietly go stale.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { createRail } from "./subject/rail.mjs";
import { createSubjectServer } from "./subject/server.mjs";
import { CASES, profileOf } from "./harness.mjs";

const MEASUREMENT = new URL("./measurements/x402-recovery-control13.json", import.meta.url);

async function runAgainst(defects, caseDef, variant) {
  const rail = createRail();
  const subject = createSubjectServer({ defects, rail });
  await subject.listen();
  try {
    const observed = await caseDef.run({ subject, rail, retryWith: variant, profile: profileOf(caseDef) });
    return { pass: caseDef.judge(observed, profileOf(caseDef)).pass, observed };
  } finally {
    await subject.close();
  }
}

async function measureAll() {
  const out = [];
  for (const caseDef of CASES) {
    for (const variant of caseDef.variants) {
      const correct = await runAgainst([], caseDef, variant);
      const broken = await runAgainst([caseDef.defect], caseDef, variant);
      out.push({
        case: caseDef.case,
        defect: caseDef.defect,
        variant,
        correct: { pass: correct.pass, charges: correct.observed.charges, handlerRuns: correct.observed.handlerRuns },
        broken: { pass: broken.pass, charges: broken.observed.charges, handlerRuns: broken.observed.handlerRuns },
      });
    }
  }
  return out;
}

test("every case discriminates: it passes a server that behaves and fails the defect it names", async () => {
  for (const caseDef of CASES) {
    for (const variant of caseDef.variants) {
      const correct = await runAgainst([], caseDef, variant);
      assert.equal(correct.pass, true, `${caseDef.case} / ${variant}: a server that behaves must pass`);

      const broken = await runAgainst([caseDef.defect], caseDef, variant);
      assert.equal(
        broken.pass,
        false,
        `${caseDef.case} / ${variant}: a server carrying ${caseDef.defect} must fail`,
      );
    }
  }
});

test("the recorded measurement still matches what the code does", async () => {
  const recorded = JSON.parse(readFileSync(MEASUREMENT, "utf8"));
  const current = await measureAll();

  const filed = recorded.cases.flatMap((c) =>
    c.runs.map((r) => ({
      case: c.case,
      defect: c.defect,
      variant: r.variant,
      correct: { pass: r.correct.pass, charges: r.correct.observed.charges, handlerRuns: r.correct.observed.handlerRuns },
      broken: { pass: r.broken.pass, charges: r.broken.observed.charges, handlerRuns: r.broken.observed.handlerRuns },
    })),
  );

  assert.deepEqual(
    current,
    filed,
    "measurements/x402-recovery-control13.json is out of date: run `npm run measure`",
  );
});
