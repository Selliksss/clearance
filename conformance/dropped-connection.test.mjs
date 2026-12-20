// The case, as a test. Two things are asserted, and the second is the one that
// matters: the recorded measurement must still match what the code does.
//
// A measurement file that can drift from the harness is a claim, not a result.
// This test re-runs every scenario on each run and fails if the recorded file no
// longer describes it - the same discipline the published vectors use elsewhere,
// so the numbers here cannot quietly go stale.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { createRail } from "./subject/rail.mjs";
import { createSubjectServer } from "./subject/server.mjs";
import { droppedConnection, judge } from "./harness.mjs";

const MEASUREMENT = new URL("./measurements/dropped-connection.json", import.meta.url);

async function runAgainst(mode, retryWith) {
  const rail = createRail();
  const subject = createSubjectServer({ mode, rail });
  await subject.listen();
  try {
    const observed = await droppedConnection({ subject, rail, retryWith });
    return { subject: mode, retryWith, pass: judge(observed).pass, observed };
  } finally {
    await subject.close();
  }
}

test("the case discriminates: it passes a server that holds the key and fails one that frees it", async () => {
  const correct = await runAgainst("correct", "fresh_signature");
  assert.equal(correct.pass, true, "the correct server must pass the case");
  assert.equal(correct.observed.charges, 1, "the correct server charges once");
  assert.equal(correct.observed.handlerRuns, 1, "the correct server runs the handler once");

  const broken = await runAgainst("frees_on_disconnect", "fresh_signature");
  assert.equal(broken.pass, false, "a server that frees on disconnect must fail the case");
  assert.equal(broken.observed.charges, 2, "and the failure must be a second charge");
});

test("the recorded measurement still matches what the code does", async () => {
  const recorded = JSON.parse(readFileSync(MEASUREMENT, "utf8"));

  const runs = [];
  for (const mode of ["correct", "frees_on_disconnect"]) {
    for (const retryWith of ["same_payment", "fresh_signature"]) {
      runs.push(await runAgainst(mode, retryWith));
    }
  }

  const current = runs.map((r) => ({
    subject: r.subject,
    retryWith: r.retryWith,
    pass: r.pass,
    charges: r.observed.charges,
    handlerRuns: r.observed.handlerRuns,
    settleCalls: r.observed.settleCalls,
  }));

  const filed = recorded.runs.map((r) => ({
    subject: r.subject,
    retryWith: r.retryWith,
    pass: r.pass,
    charges: r.observed.charges,
    handlerRuns: r.observed.handlerRuns,
    settleCalls: r.observed.settleCalls,
  }));

  assert.deepEqual(
    current,
    filed,
    "measurements/dropped-connection.json is out of date: run `npm run measure`",
  );
});
