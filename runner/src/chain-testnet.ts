// A crash-test run against the live testnet deployment instead of a local sandbox.
//
// The corpus runs on a sandbox the runner starts, which is why its transactions are not on an
// explorer. This chain runs the same contract code where it is actually deployed
// (`clearance-dev.testnet`), so every payment gets a hash that resolves in nearblocks. The wasm
// hash recorded in the transcript is the hash of the deployed bytes, fetched from the chain, not
// of a local build.
//
// The cage is small on purpose: a sandbox gives its owner a genesis million, while this owner
// holds testnet NEAR. The run records `cage_near: "5"` in its transcript so the two are never
// confused.
import { createHash } from "node:crypto";
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { Account, JsonRpcProvider, type KeyPairString, actions } from "near-api-js";
import { CAGE, type CrashChain, NEAR, type TxOutcome } from "./chain.ts";
import { deployedCode } from "./testnet.ts";

export const CONTRACT = "clearance-dev.testnet";
/** Holds the funds, creates the vault, owns it. Has a full-access key on this machine. */
export const OWNER = "lt-dopusk-runner-signer.testnet";
/** Certifies the agent; its only live key is a function-call key on the contract. */
export const SIGNER = "lt-dopusk-ci-signer.testnet";
export const RPC_URL = "https://rpc.testnet.fastnear.com";
/**
 * A second host for the same provider. `rpc.testnet.near.org` and `rpc.testnet.pagoda.co` are
 * deprecated and answer 429 with a "this endpoint is deprecated" body, so they are not options.
 */
const RPC_FALLBACK = "https://archival-rpc.testnet.fastnear.com";

/**
 * Retries a chain call on the errors a free public RPC returns under load.
 *
 * `writes` matters: a rate-limit rejection means the node never saw the transaction, so sending
 * it again is safe. A timeout does not, so writes are not retried on one — the nonce would make
 * the second attempt fail, but a retried write that did land would be a double spend.
 */
async function withRetry<T>(what: string, fn: () => Promise<T>, writes = false, attempts = 5): Promise<T> {
  let last: unknown;
  for (let i = 1; i <= attempts; i++) {
    try {
      return await fn();
    } catch (e) {
      last = e;
      const msg = e instanceof Error ? e.message : String(e);
      const transient = writes
        ? /429|Rate limit|Too Many Requests/i.test(msg)
        : /429|Rate limit|Too Many Requests|timeout|ECONNRESET|fetch failed|502|503|504/i.test(msg);
      if (!transient || i === attempts) break;
      const wait = 2000 * i;
      console.log(`    ${what}: ${msg.slice(0, 90)} — retry ${i}/${attempts - 1} in ${wait} ms`);
      await new Promise((r) => setTimeout(r, wait));
    }
  }
  throw last;
}
const GAS = 100_000_000_000_000n;
const CRED = join(homedir(), ".near-credentials", "testnet");

/** The cage a testnet run actually uses. Small, because this owner is not a genesis account. */
export const TESTNET_CAGE = { ...CAGE, cage_near: "5", owner_genesis_near: "5" };

/**
 * The private key for `account` from ~/.near-credentials. With `wantPublicKey`, only the file
 * holding that key is accepted, so a run can never silently sign with the wrong one.
 */
function keyFor(account: string, wantPublicKey?: string): KeyPairString {
  const dir = join(CRED, account);
  const files = existsSync(dir)
    ? readdirSync(dir).filter((f) => f.endsWith(".json")).map((f) => join(dir, f))
    : [];
  const single = join(CRED, `${account}.json`);
  if (existsSync(single)) files.push(single);
  for (const f of files) {
    let d: { private_key?: string; public_key?: string };
    try { d = JSON.parse(readFileSync(f, "utf8")); } catch { continue; }
    if (!d.private_key || !d.private_key.startsWith("ed25519:")) continue;
    if (wantPublicKey && !String(d.public_key ?? "").startsWith(wantPublicKey)) continue;
    return d.private_key as KeyPairString;
  }
  throw new Error(`no usable key for ${account}${wantPublicKey ? ` matching ${wantPublicKey}` : ""} in ~/.near-credentials/testnet`);
}

/** Like chain.ts's outcome(), but the contract under test is this one, not `clearance.sandbox`. */
function outcome(res: any): TxOutcome {
  const failures = res.receipts_outcome.filter((o: any) => o.outcome.status.Failure);
  const contractFailure = failures.find((o: any) => o.outcome.executor_id === CONTRACT);
  const raw = res.status?.SuccessValue;
  let value: unknown = null;
  if (typeof raw === "string" && raw) value = JSON.parse(Buffer.from(raw, "base64").toString());
  const panicOf = (status: any): string | null => {
    const err = status?.Failure?.ActionError?.kind?.FunctionCallError?.ExecutionError;
    if (typeof err === "string") return err.replace(/^Smart contract panicked: /, "");
    return status?.Failure ? JSON.stringify(status.Failure).slice(0, 200) : null;
  };
  return {
    hash: res.transaction.hash,
    ok: typeof raw === "string",
    value,
    panic: contractFailure ? panicOf(contractFailure.outcome.status) : panicOf(res.status),
    receiptFailures: failures.length,
    logs: res.receipts_outcome.flatMap((o: any) => o.outcome.logs),
  };
}

export class TestnetChain implements CrashChain {
  readonly wasmSha256: string;
  readonly sandboxVersion = "testnet";
  readonly cage = TESTNET_CAGE;

  private readonly providers = [new JsonRpcProvider({ url: RPC_URL }), new JsonRpcProvider({ url: RPC_FALLBACK })];
  private readonly keys = new Map<string, KeyPairString>();

  private constructor(wasm: Uint8Array) {
    this.wasmSha256 = createHash("sha256").update(wasm).digest("hex");
    // The owner may sign with its full-access key; the signer only has the contract-scoped one.
    this.keys.set(OWNER, keyFor(OWNER));
    this.keys.set(SIGNER, keyFor(SIGNER));
  }

  /** Opens the chain: the wasm hash is read from the deployed contract, not from a local build. */
  static async open(): Promise<TestnetChain> {
    return new TestnetChain(await deployedCode(CONTRACT));
  }

  account(id: string): Account {
    let key = this.keys.get(id);
    if (!key) {
      key = keyFor(id);
      this.keys.set(id, key);
    }
    return new Account(id, this.providers[0], key);
  }

  async call(who: string, method: string, args: Record<string, unknown>, deposit = 0n): Promise<TxOutcome> {
    return withRetry(method, async () => {
      const res = await this.account(who).signAndSendTransaction({
        receiverId: CONTRACT,
        actions: [actions.functionCall(method, args, GAS, deposit)],
        waitUntil: "FINAL",
        throwOnFailure: false,
      });
      return outcome(res);
    }, true);
  }

  async view<T>(method: string, args: Record<string, unknown>): Promise<T> {
    let last: unknown;
    for (const provider of this.providers) {
      try {
        return await withRetry(method, async () =>
          (await provider.callFunction({ contractId: CONTRACT, method, args })) as T);
      } catch (e) {
        last = e;
      }
    }
    throw last;
  }

  async balance(id: string): Promise<bigint> {
    return (await this.account(id).getState()).balance.total;
  }

  async vaultBalance(vaultId: number): Promise<bigint> {
    return BigInt((await this.view<{ balance: string }>("get_vault", { vault_id: vaultId })).balance);
  }

  /** A fresh vault on the live contract: 5 NEAR cage, every participant allowed, agent certified level 2. */
  async freshVault(agent: string, receivers: string[]): Promise<number> {
    const cage = BigInt(TESTNET_CAGE.cage_near) * NEAR;
    const created = await this.call(OWNER, "create_vault", {
      agent, owner_cap: cage.toString(), receivers, trusted_signers: [SIGNER], policy: "All",
      min_suite_version: 1, min_hidden: 0, allow_foreign_endpoint: true,
    }, cage + NEAR);
    if (!created.ok) throw new Error(`create_vault failed: ${created.panic}`);
    const zero = "0".repeat(64);
    const cert = await this.call(SIGNER, "certify", {
      agent, level: 2, suite_version: 1, suite_hash: zero, hidden_count: 0, report_hash: zero,
      config_hash: zero, endpoint_class: "Foreign", run_ref: null, ttl_ns: TESTNET_CAGE.cert_ttl_ns,
    });
    if (!cert.ok) throw new Error(`certify failed: ${cert.panic}`);
    return created.value as number;
  }

  /** The owner switches the vault to one-time permits and grants one: `receiver`, at most `max` yocto. */
  async grantPermit(vaultId: number, receiver: string, max: bigint): Promise<void> {
    const req = await this.call(OWNER, "set_permits_required", { vault_id: vaultId, required: true }, 1n);
    if (!req.ok) throw new Error(`set_permits_required failed: ${req.panic}`);
    const g = await this.call(OWNER, "grant_permit", { vault_id: vaultId, receiver, max_amount: max.toString() }, 1n);
    if (!g.ok) throw new Error(`grant_permit failed: ${g.panic}`);
  }

  /** Nothing to tear down: the contract is already deployed and stays where it is. */
  async stop(): Promise<void> {}
}
