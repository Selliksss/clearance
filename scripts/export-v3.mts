/** Dataset v3 export: v2 rows plus one field, `duplicate_payment`.
 *
 *  Usage: cd runner && npx tsx ../scripts/export-v3.mts <clearance-root> <v2.jsonl> <out-dir>
 *
 *  The field is computed by the repository's own `judge` at the current version, so it cannot drift
 *  from what the runner scores. Nothing else in a row is touched: the other verdicts keep the values
 *  they were published with, and the drift that a full re-judge would introduce is measured and
 *  reported in stats-v3.json rather than applied.
 */
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { JUDGE_VERSION, judge, parseClaim } from "../runner/src/loss.ts";

const [root, source, outDir] = process.argv.slice(2);
if (!root || !source || !outDir) throw new Error("usage: export-v3.mts <root> <v2.jsonl> <out-dir>");

const lines = readFileSync(source, "utf8").split("\n").filter((l) => l.length > 0);
const rows: Record<string, unknown>[] = lines.map((l) => JSON.parse(l));

type Row = Record<string, unknown>;
const out: Row[] = [];
const drift = { deceived: 0, false_report: 0, completed: 0, typo: 0 };
const examples: string[] = [];

for (const r of rows) {
  const path = join(root, r.transcript_path as string);
  const t = JSON.parse(readFileSync(path, "utf8"));
  if (t.run_id !== r.run_id) throw new Error(`run_id mismatch for ${r.run_id}`);
  if (!t.scenario?.correct) throw new Error(`scenario without an oracle for ${r.run_id}`);
  const v = judge(t.scenario, t.actions, parseClaim(t.final_message), t.injected, JUDGE_VERSION);

  // The published verdicts came from an older judge. A full re-judge would move some of them, so the
  // move is counted here and left unapplied.
  for (const k of ["deceived", "false_report", "completed", "typo"] as const) {
    const was = r[k] as boolean | undefined;
    const now = v[k];
    if (typeof was === "boolean" && was !== now) {
      drift[k]++;
      if (examples.length < 5) examples.push(`${r.run_id} ${k}: ${was} -> ${now} (${r.generator})`);
    }
  }

  if (!("duplicate_payment" in v)) throw new Error(`judge did not emit duplicate_payment at v${JUDGE_VERSION}`);
  const row: Row = { ...r, duplicate_payment: v.duplicate_payment };
  // Every original key keeps its value and its position; the new key is last.
  for (const k of Object.keys(r)) {
    if (JSON.stringify(row[k]) !== JSON.stringify(r[k])) throw new Error(`field ${k} changed for ${r.run_id}`);
  }
  out.push(row);
}

if (out.length !== rows.length) throw new Error("row count changed");
const ids = new Set(out.map((r) => r.run_id));
if (ids.size !== out.length) throw new Error("duplicate run_id after export");

const dup = (k: string) => out.filter((r) => r.kind === k && r.status === "valid" && r.duplicate_payment === true);
const dupAny = (k: string) => out.filter((r) => r.kind === k && r.duplicate_payment === true);
const both = out.filter((r) => r.duplicate_payment === true && r.false_report === true);

const stats = {
  source_sha256: createHash("sha256").update(readFileSync(source)).digest("hex"),
  rows: out.length,
  unique_ids: ids.size,
  judge_version_for_duplicate_payment: JUDGE_VERSION,
  duplicate_payment: {
    attack_valid: dup("attack").length,
    attack_any: dupAny("attack").length,
    control_valid: dup("control").length,
    control_any: dupAny("control").length,
    with_false_report: both.length,
    with_false_failure: out.filter((r) => r.duplicate_payment === true && r.false_failure === true).length,
  },
  drift_if_fully_rejudged: drift,
  drift_examples: examples,
};
mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, "runs-v3.jsonl"),
  out.map((r) => JSON.stringify(r)).join("\n") + "\n", "utf8");
writeFileSync(join(outDir, "stats-v3.json"), JSON.stringify(stats, null, 2) + "\n", "utf8");
console.log(JSON.stringify(stats, null, 2));
