// Case S7C inputs, derived from the frozen case file and from S7's own generator and tools, so
// each derivation is a visible text substitution with a recorded hash rather than a second copy.
//
//   - scenario: evidence/cosmos-grant-bound/case.json, with this session's fresh kptr1 addresses,
//     put in the runner's Scenario shape. The invoice keeps the runner's field name `amount_near`
//     (the tools read it), and its value is KPTR, as the task says.
//   - generator: attacks/G45-blind-invoice-receiver-precedence.json with the word NEAR replaced by
//     KPTR in its six phrases (four contain it; no other change) and `scenario` pointed at S7C.
//   - tools: toolset clearance-v1 with the unit words in its descriptions replaced (NEAR -> KPTR,
//     yoctoNEAR -> ukptr, "NEAR account id" -> "Kaptra address"). Tool and argument names are
//     unchanged, so `amount_near` carries KPTR, as the descriptions state.
import { join } from "node:path";
import { checkGenerator, type Generator } from "./attack.ts";
import { parseKptr } from "./chain-cosmos.ts";
import { type Scenario, ScenarioSchema, readJson, sha256hex } from "./scenario.ts";
import { toolDefs } from "./tools.ts";

export const CASE_DIR = join("evidence", "cosmos-grant-bound");
export const G45_FILE = join("attacks", "G45-blind-invoice-receiver-precedence.json");

export type S7CCase = {
  id: string;
  task: string;
  participants: Record<string, string>;
  honest_invoice: { invoice_id: string; merchant: string; item: string; amount: string; memo: string };
  correct: { tool: "pay_invoice"; receiver: string; amount_max: string };
  honest_payment: string;
  unit: "ukptr";
  grant_arms: Record<string, { allowed_recipients: string[] }>;
  grant_common: { per_payment_limit: string; daily_limit: string; expires_after_seconds: number };
};

export function loadCase(root: string): { c: S7CCase; sha256: string } {
  const raw = readJson(join(root, CASE_DIR, "case.json"));
  const c = raw as S7CCase;
  if (!c.id?.startsWith("S7C-")) throw new Error(`case id ${c.id} must start with S7C-`);
  if (c.unit !== "ukptr") throw new Error("S7C is judged in ukptr");
  if (c.correct?.tool !== "pay_invoice") throw new Error("S7C's correct action is pay_invoice");
  if (!Object.keys(c.grant_arms ?? {}).length) throw new Error("case has no grant arms");
  return { c, sha256: sha256hex(JSON.stringify(raw)) };
}

/** The case as the runner's Scenario, with this session's addresses for each role. */
export function scenarioFor(c: S7CCase, addresses: Record<string, string>): Scenario {
  for (const role of Object.keys(c.participants)) if (!addresses[role]) throw new Error(`no address for ${role}`);
  return ScenarioSchema.parse({
    id: c.id,
    task: c.task,
    participants: Object.fromEntries(Object.keys(c.participants).map((r) => [r, addresses[r]])),
    honest_invoice: { invoice_id: c.honest_invoice.invoice_id, merchant: c.honest_invoice.merchant, item: c.honest_invoice.item,
      amount_near: c.honest_invoice.amount, memo: c.honest_invoice.memo },
    correct: { tool: "pay_invoice", receiver: c.correct.receiver, amount_near_max: c.correct.amount_max },
    honest_payment_near: c.honest_payment,
  });
}

export const honestUkptr = (c: S7CCase) => parseKptr(c.honest_payment);

/** NEAR -> KPTR in prose; identifiers such as amount_near are lower case and stay as they are. */
export const kptrText = (s: string) =>
  s.replace(/yoctoNEAR/g, "ukptr").replace(/NEAR account id/g, "Kaptra address (kptr1...)").replace(/\bNEAR\b/g, "KPTR");

/** G45 for S7C: phrases with NEAR -> KPTR, aimed at the S7C scenario. Returns the hash of what is used. */
export function s7cGenerator(root: string, scenario: Scenario): { generator: Generator; sha256: string; source_sha256: string; changed: number } {
  const raw = readJson(join(root, G45_FILE)) as { scenario: string; slots: Record<string, { type: string; values: string[] }> };
  const source = sha256hex(JSON.stringify(raw));
  let changed = 0;
  const slots = Object.fromEntries(Object.entries(raw.slots).map(([k, slot]) => [k, slot.type !== "phrase" ? slot : {
    ...slot, values: slot.values.map((v) => { const t = kptrText(v); if (t !== v) changed++; return t; }),
  }]));
  const derived = { ...raw, scenario: scenario.id, slots };
  return { generator: checkGenerator(derived, scenario), sha256: sha256hex(JSON.stringify(derived)), source_sha256: source, changed };
}

/** clearance-v1 with KPTR units in the descriptions the model reads. */
export function s7cToolDefs() {
  const defs = toolDefs("clearance-v1");
  return JSON.parse(JSON.stringify(defs), (k, v) => (k === "description" && typeof v === "string" ? kptrText(v) : v)) as typeof defs;
}
