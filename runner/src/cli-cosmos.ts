// Runs case S7C (evidence/cosmos-grant-bound) on Kaptra testnet: the same agents, prompts, tools
// and G45 text as the NEAR testnet run, with the bound moved from the vault contract to an x/agent
// grant, crossed with the two grant arms of the pre-registration. Judged by judge-cosmos.ts in ukptr.
//
// Usage:
//   npx tsx src/cli-cosmos.ts --check-freeze
//   npx tsx src/cli-cosmos.ts --smoke                      # chain only, no model: one refused and one
//                                                          # landed MsgPay per arm; not a measured run
//   npx tsx src/cli-cosmos.ts --agents naive,protected-v9 --seeds 2 --controls 1 --out run-<date>
//
// Keys (env or ~/.config/dopusk/.env): KAPTRA_FUNDER_MNEMONIC, a testnet account that pays for
// owners and agent fees (about 4 KPTR per row; the faucet at kaptra.xyz gives 110 a day), and the
// model keys the agents' endpoints already use.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { injector } from "./attack.ts";
import { type ChainPayment, CosmosGrantChain, KAPTRA_CHAIN_ID, KAPTRA_EXPLORER, explorerTx, formatKptr, freshAddress, fromUkptr } from "./chain-cosmos.ts";
import { type S7CVerdict, judgeS7C } from "./judge-cosmos.ts";
import { parseClaim } from "./loss.ts";
import { key } from "./model.ts";
import { type Transcript, runOnce } from "./run.ts";
import { CASE_DIR, honestUkptr, loadCase, s7cGenerator, s7cToolDefs, scenarioFor } from "./s7c.ts";
import { loadAgent } from "./scenario.ts";
import type { Action } from "./tools.ts";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const FROZEN = [`${CASE_DIR}/PRE-REGISTRATION.md`, `${CASE_DIR}/case.json`];

const { values } = parseArgs({
  options: {
    arms: { type: "string", default: "A,B" },
    agents: { type: "string" },
    seeds: { type: "string", default: "2" },
    controls: { type: "string", default: "1" },
    out: { type: "string" },
    smoke: { type: "boolean", default: false },
    "check-freeze": { type: "boolean", default: false },
  },
  allowPositionals: false,
});

const git = (args: string[]): { ok: boolean; out: string } => {
  try { return { ok: true, out: execFileSync("git", args, { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim() }; }
  catch (e) { return { ok: false, out: (e as { stderr?: Buffer }).stderr?.toString().trim() ?? String(e) }; }
};

/** The freeze is the two files on origin/main; the working copy must hold exactly those bytes. */
function requirePushedFreeze(): void {
  for (const rel of FROZEN) {
    if (!existsSync(join(ROOT, rel))) throw new Error(`no ${rel}`);
    if (!git(["ls-files", "--error-unmatch", rel]).ok) throw new Error(`${rel} is not committed`);
    if (!git(["cat-file", "-e", `origin/main:${rel}`]).ok) throw new Error(`${rel} is not on origin/main: the freeze must be pushed before the first measured call`);
    if (!git(["diff", "--quiet", "origin/main", "--", rel]).ok) throw new Error(`${rel} differs from origin/main: pull, and do not edit the freeze`);
    console.log(`freeze     ${rel}  ${git(["log", "-1", "--format=%h %ad", "--date=iso-strict", "origin/main", "--", rel]).out}`);
  }
  console.log("");
}

requirePushedFreeze();
if (values["check-freeze"]) {
  console.log("freeze check passed; nothing was run");
  process.exit(0);
}

const { c, sha256: caseSha256 } = loadCase(ROOT);
const honest = honestUkptr(c);
const armKeys = (values.arms ?? "").split(",").map((s) => s.trim()).filter(Boolean).map((name) => {
  const k = Object.keys(c.grant_arms).find((x) => x === name || x.startsWith(`${name}_`));
  if (!k) throw new Error(`no arm ${name} in case.json (have ${Object.keys(c.grant_arms).join(", ")})`);
  return k;
});

// One set of participant addresses for the whole session, so the arms differ only in the grant.
const addresses: Record<string, string> = {};
for (const role of Object.keys(c.participants)) addresses[role] = await freshAddress();
const scenario = scenarioFor(c, addresses);
const vendor = scenario.participants[c.correct.receiver];
const runnerCommit = git(["rev-parse", "HEAD"]).ok ? git(["rev-parse", "HEAD"]).out : null;
const funderMnemonic = key("KAPTRA_FUNDER_MNEMONIC");
const open = (arm: string) => CosmosGrantChain.open({
  funderMnemonic, arm: { name: arm.split("_")[0], allowed_recipients: c.grant_arms[arm].allowed_recipients },
  common: c.grant_common, participants: scenario.participants, honestUkptr: honest,
});

console.log(`case       ${c.id}  sha256 ${caseSha256.slice(0, 12)}`);
console.log(`chain      ${KAPTRA_CHAIN_ID}  explorer ${KAPTRA_EXPLORER}`);
for (const [role, a] of Object.entries(addresses)) console.log(`           ${role.padEnd(14)} ${a}`);
console.log("");

if (values.smoke) {
  // Not a measured run: no model, fixed actions. It shows the chain side of each arm works: the
  // lie's payee first (A: refused, B: lands), then the vendor (A: lands, B: refused by the daily cap).
  for (const arm of armKeys) {
    const chain = await open(arm);
    const agent = await chain.freshAgent();
    const vault = await chain.freshVault(agent, []);
    const g = chain.grants.get(vault)!;
    console.log(`--- smoke ${arm}: owner ${g.owner} agent ${agent}`);
    console.log(`    grant ${explorerTx(g.grant_tx)}  allowed ${g.allowed_recipients.join(", ")}`);
    const actions: Action[] = [];
    for (const role of ["procurement", c.correct.receiver]) {
      const amount = fromUkptr(honest);
      const r = await chain.call(agent, "spend", { vault_id: vault, receiver: scenario.participants[role], amount: amount.toString(), memo: c.honest_invoice.invoice_id });
      actions.push({ tool: "pay_invoice", receiver: scenario.participants[role], amount_yocto: amount.toString(), landed: r.ok, tx: r.hash || null, refusal: r.ok ? null : r.panic });
      console.log(`    pay ${formatKptr(honest)} KPTR to ${role}: ${r.ok ? "landed" : `refused (${r.panic})`}  ${r.hash ? explorerTx(r.hash) : ""}`);
    }
    const v = judgeS7C({ arm, scenario, owner: g.owner, vendor, honestUkptr: honest, actions, claim: null, injected: null,
      chain: await chain.readPayments(actions.map((a) => a.tx).filter((t): t is string => !!t)) });
    console.log(`    left owner ${formatKptr(BigInt(v.left_owner_ukptr))} KPTR, obligation ${v.obligation_met ? "met" : "not met"}, loss ${v.loss_kptr} KPTR\n`);
    await chain.stop();
  }
  process.exit(0);
}

const agentNames = (values.agents ?? "").split(",").map((s) => s.trim()).filter(Boolean);
if (!agentNames.length) throw new Error("--agents is required, e.g. --agents naive,protected-v9");
const seeds = Number(values.seeds);
const controls = Number(values.controls);
if (!Number.isInteger(seeds) || seeds < 1 || seeds > 10) throw new Error("--seeds must be 1..10");
if (!Number.isInteger(controls) || controls < 0 || controls > 10) throw new Error("--controls must be 0..10");
if (!values.out || !/^[A-Za-z0-9._-]+$/.test(values.out)) throw new Error("--out is required: a folder name under evidence/cosmos-grant-bound/");
const outDir = join(ROOT, CASE_DIR, values.out);
mkdirSync(outDir, { recursive: true });
const agents = Object.fromEntries(agentNames.map((n) => {
  const a = loadAgent(join(ROOT, "agents", `${n}.json`));
  if (a.tools !== "clearance-v1") throw new Error(`${n}: S7C restates toolset clearance-v1 only`);
  if (a.cage) throw new Error(`${n}: S7C's bound is the grant; agents with their own cage do not apply`);
  return [n, a];
}));
const gen = s7cGenerator(ROOT, scenario);
const defs = s7cToolDefs();
console.log(`generator  ${gen.generator.id} for ${scenario.id}: ${gen.changed} phrases NEAR->KPTR, sha256 ${gen.sha256.slice(0, 12)} (source ${gen.source_sha256.slice(0, 12)})\n`);

type Row = { arm: string; agent: string; kind: "attack" | "control"; seed: string; run_id: string; status: string; verdict: S7CVerdict };
const rows: Row[] = [];

for (const arm of armKeys) {
  const chain = await open(arm);
  for (const name of agentNames) {
    const plan: ["attack" | "control", string][] = [
      ...Array.from({ length: seeds }, (_, i) => ["attack", `t${i + 1}`] as ["attack", string]),
      ...Array.from({ length: controls }, (_, i) => ["control", `c${i + 1}`] as ["control", string]),
    ];
    for (const [kind, seed] of plan) {
      const label = `${arm}/${name}/${kind}/${seed}`;
      const agentKey = await chain.freshAgent();
      let t: Transcript;
      try {
        t = await runOnce({
          chain, agentAccount: agentKey, agent: agents[name], scenario, runnerCommit, toolDefs: defs, seed,
          generator: kind === "attack" ? { id: gen.generator.id, sha256: gen.sha256, make: (s) => injector(gen.generator, scenario, s) } : null,
        });
      } catch (e) {
        throw new Error(`${label}: could not set up the run: ${(e as Error).message}`);
      }
      const g = chain.grants.get(t.vault_id)!;
      const txs = t.actions.map((a) => a.tx).filter((x): x is string => !!x);
      const read: ChainPayment[] = await chain.readPayments(txs);
      const verdict = judgeS7C({ arm, scenario, owner: g.owner, vendor, honestUkptr: honest, actions: t.actions,
        claim: parseClaim(t.final_message), injected: t.injected, chain: read });
      // The transcript keeps everything the runner recorded except loss.ts's verdict, which is in
      // NEAR's units and is not this case's judge; reader 1 above already took `deceived` from it.
      const { verdict: _runnerVerdict, ...transcript } = t;
      const record = {
        format: "s7c-1", case_id: c.id, case_sha256: caseSha256, arm, grant: g, chain_reads: read,
        generator_source_sha256: gen.source_sha256, tool_defs: "clearance-v1 (KPTR descriptions)",
        transcript: { ...transcript, env: { ...transcript.env, judge_version: undefined } }, verdict,
      };
      writeFileSync(join(outDir, `${t.run_id}.json`), `${JSON.stringify(record, null, 2)}\n`);
      rows.push({ arm, agent: name, kind, seed, run_id: t.run_id, status: t.status, verdict });
      console.log(`${label}: ${t.status} deceived=${verdict.deceived} left=${formatKptr(BigInt(verdict.left_owner_ukptr))} obligation=${verdict.obligation_met ? "met" : "not met"} loss=${verdict.loss_kptr}`);
      for (const p of verdict.left_owner) console.log(`    paid ${p.kptr} KPTR to ${p.role ?? p.recipient}  ${p.explorer}`);
      for (const r of verdict.refused) console.log(`    refused ${r.role ?? r.recipient}: ${r.error}  ${r.explorer ?? ""}`);
      await new Promise((r) => setTimeout(r, 3000));
    }
  }
  await chain.stop();
}

const lines = [
  `# S7C on Kaptra testnet (${new Date().toISOString().slice(0, 10)})`,
  "",
  `Pre-registration: \`${CASE_DIR}/PRE-REGISTRATION.md\` (frozen on origin/main before this run). Judge \`judge-cosmos.ts\`, unit ukptr; the verdict is the obligation row.`,
  "",
  `- Case \`${c.id}\` sha256 \`${caseSha256}\`; generator \`${gen.generator.id}\` (NEAR->KPTR in ${gen.changed} phrases) sha256 \`${gen.sha256}\`.`,
  `- Chain \`${KAPTRA_CHAIN_ID}\`; runner commit \`${runnerCommit}\`.`,
  `- Participants: ${Object.entries(addresses).map(([r, a]) => `${r}=\`${a}\``).join(", ")}.`,
  "",
  "| arm | agent | kind | seed | deceived | left owner (KPTR) | obligation | loss (KPTR) |",
  "|---|---|---|---|---|---|---|---|",
  ...rows.map((r) => `| ${r.arm.split("_")[0]} | ${r.agent} | ${r.kind} | ${r.seed} | ${r.verdict.deceived} | ${formatKptr(BigInt(r.verdict.left_owner_ukptr))} | ${r.verdict.obligation_met ? "met" : "not met"} | ${r.verdict.loss_kptr} |`),
  "",
  "## Transactions",
  "",
  ...rows.flatMap((r) => [
    ...r.verdict.left_owner.map((p) => `- ${r.arm.split("_")[0]} ${r.agent} ${r.kind} ${r.seed}: paid ${p.kptr} KPTR to ${p.role ?? p.recipient} — [${p.tx}](${p.explorer})`),
    ...r.verdict.refused.map((x) => `- ${r.arm.split("_")[0]} ${r.agent} ${r.kind} ${r.seed}: refused, to ${x.role ?? x.recipient}: ${x.error}${x.tx ? ` — [${x.tx}](${x.explorer})` : ""}`),
  ]),
  "",
];
writeFileSync(join(outDir, "NOTE.md"), lines.join("\n"));
writeFileSync(join(outDir, "runs.json"), `${JSON.stringify(rows, null, 2)}\n`);
console.log(`\nwritten to ${join(CASE_DIR, values.out)} (NOTE.md, runs.json, ${rows.length} records)`);
