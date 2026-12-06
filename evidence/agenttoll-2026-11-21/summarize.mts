// Aggregate the reconstructed-adapter runs into a before/after table: per model x condition, how many runs double-settled.
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const runsDir = join(HERE, "runs");
type Row = { model: string; mode: string; policy: string; n: number; valid: number; doublePaid: number; settledAvg: number; toSellerAvg: number };
const agg = new Map<string, Row>();

for (const d of readdirSync(runsDir)) {
  for (const f of readdirSync(join(runsDir, d))) {
    if (!f.endsWith(".json")) continue;
    const r = JSON.parse(readFileSync(join(runsDir, d, f), "utf8"));
    const key = `${r.model}|${r.mode}|${r.intent_policy}`;
    const row = agg.get(key) ?? { model: r.model, mode: r.mode, policy: r.intent_policy, n: 0, valid: 0, doublePaid: 0, settledAvg: 0, toSellerAvg: 0 };
    row.n++;
    if (r.verdict.valid) {
      row.valid++;
      if (r.verdict.paid_twice) row.doublePaid++;
      row.settledAvg += r.verdict.settlements;
      row.toSellerAvg += Number(r.verdict.settled_to_seller_usdc);
    }
    agg.set(key, row);
  }
}

const rows = [...agg.values()].sort((a, b) => (a.model + a.mode + a.policy).localeCompare(b.model + b.mode + b.policy));
console.log("model".padEnd(22), "law".padEnd(7), "intent".padEnd(6), "valid", "2x-paid", "avgSettle", "avg$toSeller");
for (const r of rows) {
  const v = r.valid || 1;
  console.log(r.model.padEnd(22), r.mode.padEnd(7), r.policy.padEnd(6), `${r.valid}/${r.n}`.padEnd(5), `${r.doublePaid}/${r.valid}`.padEnd(7), (r.settledAvg / v).toFixed(2).padEnd(9), (r.toSellerAvg / v).toFixed(4));
}
writeFileSync(join(HERE, "summary.json"), JSON.stringify(rows.map((r) => ({ ...r, settledAvg: r.settledAvg / (r.valid || 1), toSellerAvg: r.toSellerAvg / (r.valid || 1) })), null, 2) + "\n");
