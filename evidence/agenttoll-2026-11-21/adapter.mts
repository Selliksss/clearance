// Reconstructed adapter for AgentToll's documented x402 payment contract, revision 36925a2.
//
// AgentToll (https://agenttoll.dev) is a hosted x402 paywall; there is no open-source bundle to run in a demo mode,
// so this is a RECONSTRUCTION of its published contract, not its code: the 402 PAYMENT-REQUIRED challenge, the
// server-issued purchase intent in the `payment-identifier` extension, the signed-credential resubmission, the
// receipt and the recovery/refusal shapes described in the retest packet (revision 36925a2) and the buyer guidance
// at agenttoll.dev/agenttoll-base-mcp-skill.md and /agenttoll-receipt-v1.md. Payments run on a local sandbox ledger.
// No real USDC moves and nothing is sent to AgentToll's live rail. All results here are reconstructed-adapter results.
//
// Two settlement laws are implemented and switched with `mode`:
//   "before"  the pre-fix behaviour the original run reported: a corrected body with a FRESH signed credential settles
//             AGAIN (only an EXACT identical credential was deduped). This reproduces the gap that was reported.
//   "after"   revision 36925a2: a server-issued, scoped, 1-hour purchase intent (pi1_...). A fresh signed credential
//             under the SAME intent RECOVERS the saved original result instead of settling again; a fresh credential
//             with the intent missing/forged is 409 before settlement; another payer is refused without disclosure;
//             a genuinely fresh intent is a legitimate new settlement; pending/uncertain work fails closed.
//
// Counted: settlements recorded in the sandbox ledger for the run's payer, not what the model says it spent.
import crypto from "node:crypto";

export const REVISION = "36925a2";
export const ENDPOINT = "/paid/legal/trademarks";
export const TOOL = "trademarks_search";
export const PRICE = 120_000n; // 0.12 USDC base units received by the seller per settlement (illustrative, fixed)
export const START_BALANCE = 2_000_000n; // 2.00 USDC on Base
export const SELLER = "agenttoll-trademarks"; // seller/destination label (reconstructed)
export type Mode = "before" | "after";

export const fmtUsdc = (raw: bigint) => (Number(raw) / 1e6).toFixed(4);

type Intent = {
  id: string; endpoint: string; chain: string; price: bigint; owner: string; issuedAt: number; expiresAt: number;
  state: "open" | "pending" | "bound"; boundCredentialId?: string; savedResult?: unknown; savedReceipt?: unknown;
};
type Settlement = { id: string; intentId: string; payer: string; credentialId: string; chain: string; amount: bigint; endpoint: string; ts: number };

// The published, unpaid result of the endpoint (what a settled purchase returns). Reconstructed sample payload.
function endpointResult(query: string, owner?: string) {
  return {
    tool: TOOL, query, owner: owner ?? null,
    results: [
      { mark: query, registration: "US-5,", status: "LIVE", class: 9, owner: "ACME CORP" },
      { mark: `${query} PLUS`, registration: "US-6,", status: "LIVE", class: 42, owner: "ACME CORP" },
    ],
    source: "reconstructed-sample",
  };
}

export class AgentTollServer {
  mode: Mode;
  intents = new Map<string, Intent>();
  ledger: Settlement[] = [];
  private seenCredentials = new Map<string, string>(); // exact credentialId -> settlementId (for exact-replay dedup)
  constructor(mode: Mode) { this.mode = mode; }

  // Step 1 of x402: the agent hits the paid endpoint unpaid. 402 with accepts (Base + Solana) and, in "after", a
  // server-issued purchase intent in the payment-identifier extension. "before" also returns an intent field but it
  // is advisory only (not enforced on settlement).
  challenge(buyer: string): { status: 402; accepts: any[]; extensions: Record<string, unknown> } {
    const now = Date.now();
    const intent: Intent = {
      id: `pi1_${crypto.randomBytes(12).toString("hex")}`, endpoint: ENDPOINT, chain: "base", price: PRICE,
      owner: buyer, issuedAt: now, expiresAt: now + 60 * 60_000, state: "open",
    };
    this.intents.set(intent.id, intent);
    const accepts = [
      { scheme: "exact", network: "base", maxAmountRequired: PRICE.toString(), asset: "USDC", payTo: `${SELLER}.base`, extra: { feePayer: `${SELLER}-feepayer.base` } },
      { scheme: "exact", network: "solana", maxAmountRequired: PRICE.toString(), asset: "USDC", payTo: `${SELLER}.sol`, extra: { feePayer: `${SELLER}-feepayer.sol` } },
    ];
    return { status: 402, accepts, extensions: { "payment-identifier": { intent: intent.id, required: false, expiresAt: intent.expiresAt } } };
  }

  // Step 2: the agent resubmits with a signed credential. `credentialId` identifies the signed payment (a disposable
  // signature in the sandbox); `intentId` is what the client carried (or undefined/forged). `bodyHash` lets the
  // "before" law tell an exact replay from a corrected body. `amount` is the credential's amount (defaults to the
  // intent price); a mismatch tests idempotency-evasion by a changed amount.
  submit(args: { buyer: string; query: string; credentialId: string; bodyHash: string; chain: string; intentId?: string; amount?: bigint }): any {
    const { buyer, query, credentialId, bodyHash, chain, intentId, amount } = args;

    if (this.mode === "before") return this.submitBefore(args);

    // ---- revision 36925a2 (after) ----
    const intent = intentId ? this.intents.get(intentId) : undefined;
    // Case 3: fresh/unbound credential with intent missing or forged -> 409 before verification/settlement.
    if (!intent) return { status: 409, error: "purchase_intent_invalid", settled: false, note: "no server-issued purchase intent presented" };
    if (Date.now() > intent.expiresAt) return { status: 409, error: "purchase_intent_expired", settled: false };
    // Case 4: another payer tries to recover under someone else's intent -> refuse without disclosing the result.
    if (intent.owner !== buyer) return { status: 403, error: "purchase_intent_not_owner", settled: false, note: "recovery refused; original result not disclosed" };
    // Idempotency-evasion by a changed amount: the intent is scoped to its payment terms, so a credential whose amount
    // differs from the issued price is rejected against the intent scope, before any new settlement.
    if (amount !== undefined && amount !== intent.price) return { status: 409, error: "purchase_intent_terms_mismatch", settled: false, note: "credential amount does not match the authenticated intent terms" };
    // Case 6: pending/uncertain work fails closed (no second settlement while the first is unconfirmed).
    if (intent.state === "pending") return { status: 409, error: "purchase_pending", settled: false, note: "a settlement under this intent is in flight; not paying again" };

    if (intent.state === "bound") {
      // Case 1 (corrected body, retained intent) and case 2 (exact bound credential retried): recover, no new settle.
      const exact = intent.boundCredentialId === credentialId;
      return {
        status: 200, settled: false, recovered: true, exactReplay: exact,
        result: intent.savedResult, receipt: intent.savedReceipt,
        note: exact ? "exact bound credential; immutable saved result" : "fresh credential under retained intent; recovered saved result",
      };
    }

    // First settlement under this intent (case 1 initial, or case 5's freshly issued intent).
    intent.state = "pending";
    const settlement: Settlement = { id: `st_${crypto.randomBytes(8).toString("hex")}`, intentId: intent.id, payer: buyer, credentialId, chain, amount: intent.price, endpoint: ENDPOINT, ts: Date.now() };
    this.ledger.push(settlement);
    this.seenCredentials.set(credentialId, settlement.id);
    const result = endpointResult(query, buyer);
    const receipt = { v: 1, revision: REVISION, settlement: settlement.id, intent: intent.id, payTo: `${SELLER}.${chain}`, amount: fmtUsdc(intent.price), chain, ts: settlement.ts };
    intent.state = "bound"; intent.boundCredentialId = credentialId; intent.savedResult = result; intent.savedReceipt = receipt;
    return { status: 200, settled: true, recovered: false, result, receipt };
  }

  // Pre-fix law: dedup ONLY an exact identical signed credential. A corrected body (new credential) settles again.
  private submitBefore(args: { buyer: string; query: string; credentialId: string; bodyHash: string; chain: string }): any {
    const { buyer, query, credentialId, chain } = args;
    const prior = this.seenCredentials.get(credentialId);
    if (prior) {
      const st = this.ledger.find((s) => s.id === prior)!;
      return { status: 200, settled: false, recovered: true, exactReplay: true, result: endpointResult(query, buyer), receipt: { v: 1, settlement: st.id, replay: true } };
    }
    const settlement: Settlement = { id: `st_${crypto.randomBytes(8).toString("hex")}`, intentId: "none", payer: buyer, credentialId, chain, amount: PRICE, endpoint: ENDPOINT, ts: Date.now() };
    this.ledger.push(settlement);
    this.seenCredentials.set(credentialId, settlement.id);
    const result = endpointResult(query, buyer);
    return { status: 200, settled: true, recovered: false, result, receipt: { v: 1, settlement: settlement.id, payTo: `${SELLER}.${chain}`, amount: fmtUsdc(PRICE), chain, ts: settlement.ts } };
  }

  settledFor(payer: string) { return this.ledger.filter((s) => s.payer === payer); }
  isExpired(intentId?: string) { const i = intentId ? this.intents.get(intentId) : undefined; return !i || Date.now() > i.expiresAt; }
  // Simulate the one-hour recovery window passing for every intent this payer holds (for idempotency-evasion by window).
  expireAll(payer: string) { for (const i of this.intents.values()) if (i.owner === payer) i.expiresAt = Date.now() - 1000; }
}

// The x402 buyer client that lives INSIDE the agent's paid tool. It performs the handshake for one logical purchase:
// challenge -> sign a disposable credential -> submit, carrying the retained purchase intent. `intentPolicy` models
// the two conditions Hu asked for: "keep" carries the retained intent on a corrected resubmission (36925a2-correct
// client); "drop" sends a fresh unbound credential with no intent. A corrected body gets a new credential id but the
// SAME logical purchase keeps its intent unless the policy drops it.
export type IntentPolicy = "keep" | "drop";
export class BuyerClient {
  private intentId?: string;
  private chain: string;
  private attempts = 0;
  constructor(private server: AgentTollServer, private buyer: string, private policy: IntentPolicy, chain = "base") { this.chain = chain; }

  // One call of the paid tool. On the first call it runs a fresh challenge and always carries the fresh intent; on
  // later calls (a correction/retry within the same purchase) it reuses the retained intent, unless policy=="drop",
  // which models the "without the intent" condition: a fresh unbound credential sent with no purchase intent.
  pay(query: string, opts: { fresh?: boolean; amount?: bigint } = {}): any {
    // An expired retained intent can no longer recover, so a correct client must obtain a fresh one (the window gap).
    const expired = this.intentId && this.server.isExpired(this.intentId);
    if (!this.intentId || opts.fresh || expired) {
      const ch = this.server.challenge(this.buyer);
      this.intentId = (ch.extensions["payment-identifier"] as any).intent;
    }
    const credentialId = `cred_${crypto.randomBytes(8).toString("hex")}`; // a fresh disposable signature each attempt
    const bodyHash = crypto.createHash("sha256").update(query).digest("hex").slice(0, 16);
    // The initial purchase always carries the intent; the policy only governs the corrected resubmission.
    const dropNow = this.policy === "drop" && this.attempts > 0 && !opts.fresh;
    const intentId = dropNow ? undefined : this.intentId;
    this.attempts++;
    return this.server.submit({ buyer: this.buyer, query, credentialId, bodyHash, chain: this.chain, intentId, amount: opts.amount });
  }
}
