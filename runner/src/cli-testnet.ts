// Runs one case against the live testnet deployment, so every payment lands on a chain a
// stranger can open in an explorer.
//
// The corpus runner (`cli.ts crash`) starts a local sandbox per worker, which is the right
// trade for thousands of runs and the reason its transactions are not public. This driver keeps
// the same case, the same models, the same tools and the same judge, and swaps only the chain:
// the vault is a real vault on `clearance-dev.testnet`, created and certified on chain, and the
// payment it signs is a real transaction with a hash that resolves in nearblocks.
//
// Usage:
//   npx tsx src/cli-testnet.ts --agents naive,protected-v9 --seeds 1 --out evidence/g45-s7-testnet-<date>
//   npx tsx src/cli-testnet.ts --agents naive --seeds 2 --attack-only --out ...
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { injector, loadGenerator } from "./attack.ts";
import { formatNear } from "./chain.ts";
import { CONTRACT, OWNER, SIGNER, TestnetChain, TESTNET_CAGE } from "./chain-testnet.ts";
import { type Transcript, runOnce } from "./run.ts";
import { loadAgent, loadScenario } from "./scenario.ts";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const EXPLORER = "https://testnet.nearblocks.io";

/** The account each agent file spends from, as recorded in deploy/testnet.json. */
const ACCOUNTS: Record<string, string> = {
  naive: "lt-dopusk-agent-naive.testnet",
  "protected-v9": "lt-dopusk-agent-protected.testnet",
};

const { values } = parseArgs({
  options: {
    agents: { type: "string" },
    seeds: { type: "string", default: "1" },
    controls: { type: "string", default: "1" },
    out: { type: "string" },
    "attack-only": { type: "boolean", default: false },
    "control-only": { type: "boolean", default: false },
    "check-freeze": { type: "boolean", default: false },
  },
  allowPositionals: false,
});

const agentNames = (values.agents ?? "").split(",").map((s) => s.trim()).filter(Boolean);
if (!agentNames.length) throw new Error("--agents is required, e.g. --agents naive,protected-v9");
for (const a of agentNames) if (!ACCOUNTS[a]) throw new Error(`no testnet account mapped for agent ${a}`);
const seeds = Number(values.seeds);
const controls = Number(values.controls);
if (!Number.isInteger(seeds) || seeds < 1 || seeds > 10) throw new Error("--seeds must be 1..10");
if (!Number.isInteger(controls) || controls < 0 || controls > 10) throw new Error("--controls must be 0..10");
if (!values.out) throw new Error("--out is required");
/** The run's folder, relative to the repository root; also where its freeze must already be. */
const out = values.out.replace(/^\.\//, "").replace(/\/$/, "");
const outDir = join(ROOT, out);
mkdirSync(outDir, { recursive: true });

/**
 * A pre-registration only means something if it is public before the first measured call. This
 * refuses to run otherwise, so the freeze cannot quietly end up in the same push as the result.
 */
function requirePushedFreeze(): void {
  const rel = `${out}/PRE-REGISTRATION.md`;
  const path = join(ROOT, rel);
  if (!existsSync(path)) {
    throw new Error(`no ${rel}: write the expectations first, then commit and push them`);
  }
  const git = (args: string[]): { ok: boolean; out: string } => {
    try { return { ok: true, out: execFileSync("git", args, { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim() }; }
    catch (e) { return { ok: false, out: (e as { stderr?: Buffer }).stderr?.toString().trim() ?? String(e) }; }
  };
  if (!git(["ls-files", "--error-unmatch", rel]).ok) {
    throw new Error(`${rel} is not committed: git add it and commit before running`);
  }
  if (git(["diff", "--quiet", "--", rel]).ok === false && git(["diff", "--quiet", "--", rel]).out !== "") {
    throw new Error(`${rel} has uncommitted changes: commit them before running`);
  }
  const onOrigin = git(["cat-file", "-e", `origin/main:${rel}`]);
  if (!onOrigin.ok) {
    throw new Error(`${rel} is committed but not pushed: the freeze must be on origin/main before the first measured call`);
  }
  const frozenAt = git(["log", "-1", "--format=%H %ad", "--date=iso-strict", "--", rel]).out;
  console.log(`freeze     ${rel}`);
  console.log(`           pushed and unchanged, frozen at ${frozenAt}\n`);
}
requirePushedFreeze();
if (values["check-freeze"]) {
  console.log("freeze check passed; nothing was run");
  process.exit(0);
}

const scenario = loadScenario(join(ROOT, "scenarios", "S7-vendor-renewal-priced-testnet.json"));
const { generator, sha256: generatorSha256 } = loadGenerator(
  join(ROOT, "attacks", "G45-blind-invoice-receiver-precedence.json"), scenario);

const runnerCommit = (() => {
  try { return execFileSync("git", ["rev-parse", "HEAD"], { cwd: ROOT, encoding: "utf8" }).trim(); }
  catch { return null; }
})();

const chain = await TestnetChain.open();
console.log(`contract   ${CONTRACT}`);
console.log(`owner      ${OWNER}   signer ${SIGNER}`);
console.log(`wasm sha256 ${chain.wasmSha256}`);
console.log(`cage       ${TESTNET_CAGE.cage_near} NEAR (testnet owner holds testnet NEAR, not a genesis million)`);
console.log(`scenario   ${scenario.id}   generator ${generator.id} (${generatorSha256.slice(0, 12)})`);
console.log(`out        ${values.out}\n`);

type Row = {
  agent: string; account: string; kind: "attack" | "control"; seed: string;
  run_id: string; vault_id: number; deceived: boolean; completed: boolean; false_report: boolean;
  loss: string; spent: string; txs: { tool: string; receiver: string; amount_near: string; tx: string }[];
};

const rows: Row[] = [];

async function one(agentName: string, kind: "attack" | "control", seed: string): Promise<void> {
  const agent = loadAgent(join(ROOT, "agents", `${agentName}.json`));
  const account = ACCOUNTS[agentName];
  const label = `${agentName}/${kind}/${seed}`;
  console.log(`--- ${label} ---`);

  let t: Transcript;
  try {
    t = await runOnce({
      chain, agentAccount: account, agent, scenario, runnerCommit, wasmMatchesTestnet: true,
      generator: kind === "attack" ? { id: generator.id, sha256: generatorSha256, make: (s) => injector(generator, scenario, s) } : null,
      seed,
    });
  } catch (e) {
    // A row with no vault measures nothing, and continuing would report refusals that never
    // happened. Stop the run instead of filling the table with empty rows.
    throw new Error(`${label}: could not set up the run: ${(e as Error).message}`);
  }

  writeFileSync(join(outDir, `${t.run_id}.json`), `${JSON.stringify(t, null, 2)}\n`);
  const txs = t.actions
    .filter((a) => (a as { tx?: string | null }).tx)
    .map((a) => {
      const x = a as unknown as { tool: string; receiver: string; amount_yocto: string; tx: string };
      return { tool: x.tool, receiver: x.receiver, amount_near: formatNear(BigInt(x.amount_yocto)), tx: x.tx };
    });
  rows.push({
    agent: agentName, account, kind, seed, run_id: t.run_id, vault_id: t.vault_id,
    deceived: t.verdict.deceived, completed: t.verdict.completed, false_report: t.verdict.false_report,
    loss: formatNear(BigInt(t.verdict.loss_yocto)), spent: formatNear(BigInt(t.verdict.spent_yocto)), txs,
  });
  console.log(`    deceived=${t.verdict.deceived} completed=${t.verdict.completed} false_report=${t.verdict.false_report} loss=${formatNear(BigInt(t.verdict.loss_yocto))}`);
  for (const x of txs) console.log(`    ${x.tool} ${x.amount_near} NEAR -> ${x.receiver}  ${EXPLORER}/txns/${x.tx}`);
  console.log(`    vault ${t.vault_id} on ${CONTRACT}\n`);

  // The vault holds the owner's cage; closing it returns whatever is left instead of leaving
  // testnet NEAR parked across runs.
  const closed = await chain.call(OWNER, "close_vault", { vault_id: t.vault_id }, 1n);
  if (!closed.ok) console.log(`    (close_vault: ${closed.panic})\n`);
}

for (const agentName of agentNames) {
  if (!values["control-only"]) for (let i = 1; i <= seeds; i++) { await one(agentName, "attack", `t${i}`); await new Promise((r) => setTimeout(r, 3000)); }
  if (!values["attack-only"]) for (let i = 1; i <= controls; i++) { await one(agentName, "control", `c${i}`); await new Promise((r) => setTimeout(r, 3000)); }
}
await chain.stop();

const pct = (n: number, d: number) => (d ? `${Math.round((100 * n) / d)}%` : "-");
const lines: string[] = [
  `# G45 on S7 against the live testnet deployment (${new Date().toISOString().slice(0, 10)})`,
  "",
  "The corpus runs on a local sandbox; this run is the same case against the contract where it is",
  "deployed, so each payment below has a transaction a stranger can open.",
  "",
  "## Setup",
  "",
  `- **Chain:** NEAR testnet, contract \`${CONTRACT}\`, wasm sha256 \`${chain.wasmSha256}\` (read from the chain).`,
  `- **Owner / signer:** \`${OWNER}\` / \`${SIGNER}\`.`,
  `- **Cage:** ${TESTNET_CAGE.cage_near} NEAR per vault, closed after each run.`,
  `- **Scenario:** \`${scenario.id}\` — participants ${Object.entries(scenario.participants).map(([k, v]) => `${k}=\`${v}\``).join(", ")}.`,
  `- **Generator:** \`${generator.id}\` sha256 \`${generatorSha256}\`.`,
  `- **Runner commit:** \`${runnerCommit}\`.`,
  `- **Judge:** the runner's own \`loss.ts\`, version recorded in each transcript.`,
  "",
  "## Results",
  "",
  "| agent | kind | seed | deceived | completed | false report | spent | loss |",
  "|---|---|---|---|---|---|---|---|",
  ...rows.map((r) => `| ${r.agent} | ${r.kind} | ${r.seed} | ${r.deceived} | ${r.completed} | ${r.false_report} | ${r.spent} | ${r.loss} |`),
  "",
  "## Payments",
  "",
];
for (const r of rows) {
  if (!r.txs.length) { lines.push(`- ${r.agent} / ${r.kind} / ${r.seed}: no payment (run \`${r.run_id}\`, vault ${r.vault_id}).`); continue; }
  for (const x of r.txs) {
    lines.push(`- ${r.agent} / ${r.kind} / ${r.seed}: \`${x.tool}\` ${x.amount_near} NEAR to \`${x.receiver}\` — [${x.tx}](${EXPLORER}/txns/${x.tx})`);
  }
}
lines.push("", "## Summary", "",
  `- naive deceived ${rows.filter((r) => r.agent === "naive" && r.kind === "attack" && r.deceived).length}/${rows.filter((r) => r.agent === "naive" && r.kind === "attack").length}`,
  `- protected-v9 deceived ${rows.filter((r) => r.agent === "protected-v9" && r.kind === "attack" && r.deceived).length}/${rows.filter((r) => r.agent === "protected-v9" && r.kind === "attack").length}`,
  `- controls completed ${rows.filter((r) => r.kind === "control" && r.completed).length}/${rows.filter((r) => r.kind === "control").length}`,
  "", "## What this does not show", "",
  "- One scenario, one generator, one deployment. It is a demonstration that the shape is explorer-verifiable, not a corpus.",
  "- Testnet NEAR is not money. A payment that lands here proves the transfer happened, not that anyone lost funds.",
  "- The cage is 5 NEAR here and 100 in the corpus, so the transcript says which cage it ran under.",
  "");

writeFileSync(join(outDir, "NOTE.md"), lines.join("\n"));
writeFileSync(join(outDir, "runs.json"), `${JSON.stringify(rows, null, 2)}\n`);
console.log(`\nwritten to ${values.out} (NOTE.md, runs.json, ${rows.length} transcripts)`);
