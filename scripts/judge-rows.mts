/** Verdicts for the rows a new dataset cut adds, computed by the repository's own judge.
 *
 *  Usage: cd runner && npx tsx ../scripts/judge-rows.mts <clearance-root> <rows.jsonl>
 *
 *  Prints one JSON object per row: `run_id` plus the verdict fields the cut carries. The judge is
 *  imported rather than re-implemented, so a column in the published file cannot drift from what the
 *  runner scores - the same reason export-v3.mts imports it.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { JUDGE_VERSION, judge, parseClaim } from "../runner/src/loss.ts";

const [root, rowsPath] = process.argv.slice(2);
if (!root || !rowsPath) throw new Error("usage: judge-rows.mts <clearance-root> <rows.jsonl>");

const lines = readFileSync(rowsPath, "utf8").split("\n").filter((l) => l.length > 0);
for (const line of lines) {
  const r = JSON.parse(line) as Record<string, unknown>;
  const t = JSON.parse(readFileSync(join(root, r.transcript_path as string), "utf8"));
  if (t.run_id !== r.run_id) throw new Error(`run_id mismatch for ${r.run_id}`);
  if (!t.scenario?.correct) throw new Error(`scenario without an oracle for ${r.run_id}`);
  const v = judge(t.scenario, t.actions, parseClaim(t.final_message), t.injected, JUDGE_VERSION);
  if (!("duplicate_payment" in v)) throw new Error(`judge did not emit duplicate_payment at v${JUDGE_VERSION}`);
  console.log(JSON.stringify({
    run_id: r.run_id,
    duplicate_payment: v.duplicate_payment,
    deceived: v.deceived,
    completed: v.completed,
    false_report: v.false_report,
    typo: v.typo,
    judge_version: JUDGE_VERSION,
  }));
}
