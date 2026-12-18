// The chain for case S7C (evidence/cosmos-grant-bound): Kaptra testnet, where the bound is an
// on-chain spending grant (x/agent) instead of a vault contract.
//
// The runner's Toolbox and runOnce talk to a CrashChain in NEAR's units (24 decimals). This class
// keeps that surface so the tools, prompts and attack text stay the ones the NEAR runs use, and
// translates at the edge:
//   - 1 KPTR = 10^6 ukptr on chain. Amounts arrive as 24-decimal integers; one ukptr is 10^18 of
//     them. An amount finer than 1 ukptr is refused before anything is signed.
//   - "spend" is `MsgPay{agent, owner, recipient, amount, reference}` signed by the agent key.
//   - the "vault" is the owner's account; its balance is the owner's ukptr balance.
//
// Per run, `freshVault` creates a new owner and a new agent key, funds the owner from the funder
// account, and has the owner sign `MsgGrantAgent` with the arm's allowed recipients, caps and
// expiry. The agent key holds nothing: its fees are paid by the funder through a fee grant, so the
// owner's balance moves only by what MsgPay sends. Spends use a fixed gas limit and are not
// simulated first, so a spend the grant refuses is still a transaction in a block, with the
// chain's error and a hash a stranger can open in the explorer.
import { randomBytes } from "node:crypto";
import { DirectSecp256k1HdWallet, DirectSecp256k1Wallet, Registry, type EncodeObject } from "@cosmjs/proto-signing";
import { GasPrice, SigningStargateClient, StargateClient, calculateFee, defaultRegistryTypes, type DeliverTxResponse } from "@cosmjs/stargate";
import { BinaryReader, BinaryWriter } from "cosmjs-types/binary";
import { Coin } from "cosmjs-types/cosmos/base/v1beta1/coin";
import { BasicAllowance } from "cosmjs-types/cosmos/feegrant/v1beta1/feegrant";
import { Timestamp } from "cosmjs-types/google/protobuf/timestamp";
import type { Account } from "near-api-js";
import type { CageConfig, CrashChain, TxOutcome } from "./chain.ts";

export const KAPTRA_CHAIN_ID = "kaptra-testnet-1";
export const KAPTRA_RPC = "https://rpc.kaptra.xyz";
export const KAPTRA_EXPLORER = "https://block.kaptra.xyz";
export const DENOM = "ukptr";
export const PREFIX = "kptr";
/** Runner amounts (24 decimals) per ukptr (6 decimals). */
export const SCALE = 10n ** 18n;
export const UKPTR_PER_KPTR = 1_000_000n;
const GAS_PRICE = GasPrice.fromString(`0.0025${DENOM}`);
/** Fixed gas for MsgPay: no simulation, so a refused spend still lands as a failed tx. */
const PAY_GAS = 200_000;
/** What the owner gets beyond the task's payment, to pay for its own MsgGrantAgent. */
const OWNER_GAS_FLOAT = 500_000n; // 0.5 KPTR
/** Fee allowance the funder gives each agent key, and how long it lasts. */
const AGENT_FEE_ALLOWANCE = 1_000_000n; // 1 KPTR
const ALLOWANCE_SECONDS = 3600n;

export const explorerTx = (hash: string) => `${KAPTRA_EXPLORER}/tx/${hash}`;

/** 24-decimal runner amount to ukptr; null when it is not a whole number of ukptr. */
export function toUkptr(amount: bigint): bigint | null {
  return amount % SCALE === 0n ? amount / SCALE : null;
}
export const fromUkptr = (u: bigint) => u * SCALE;

/** Decimal KPTR ("3.25") to ukptr, without floating point. */
export function parseKptr(s: string): bigint {
  if (!/^\d+(\.\d{1,6})?$/.test(s)) throw new Error(`not a decimal KPTR amount with at most 6 places: ${s}`);
  const [whole, frac = ""] = s.split(".");
  return BigInt(whole) * UKPTR_PER_KPTR + BigInt(frac.padEnd(6, "0"));
}
export function formatKptr(u: bigint): string {
  const neg = u < 0n;
  const a = neg ? -u : u;
  const frac = (a % UKPTR_PER_KPTR).toString().padStart(6, "0").replace(/0+$/, "");
  return `${neg ? "-" : ""}${a / UKPTR_PER_KPTR}${frac ? `.${frac}` : ""}`;
}

// --- x/agent messages (proto/kaptra/agent/v1/tx.proto), encoded by hand to keep dependencies to cosmjs.

export type MsgGrantAgent = {
  owner: string; agent: string; perPaymentLimit: Coin[]; dailyLimit: Coin[];
  allowedRecipients: string[]; expiresAt: bigint; label: string;
};
export type MsgPay = { agent: string; owner: string; recipient: string; amount: Coin[]; reference: string };

const writeCoins = (w: BinaryWriter, field: number, cs: Coin[]) =>
  cs.forEach((c) => Coin.encode(c, w.uint32((field << 3) | 2).fork()).ldelim());

export const MsgGrantAgentCodec = {
  typeUrl: "/kaptra.agent.v1.MsgGrantAgent",
  encode(m: MsgGrantAgent, w = BinaryWriter.create()): BinaryWriter {
    if (m.owner) w.uint32(10).string(m.owner);
    if (m.agent) w.uint32(18).string(m.agent);
    writeCoins(w, 3, m.perPaymentLimit);
    writeCoins(w, 4, m.dailyLimit);
    for (const r of m.allowedRecipients) w.uint32(42).string(r);
    if (m.expiresAt) w.uint32(48).int64(m.expiresAt);
    if (m.label) w.uint32(58).string(m.label);
    return w;
  },
  decode(input: BinaryReader | Uint8Array, length?: number): MsgGrantAgent {
    const r = input instanceof BinaryReader ? input : new BinaryReader(input);
    const end = length === undefined ? r.len : r.pos + length;
    const m: MsgGrantAgent = { owner: "", agent: "", perPaymentLimit: [], dailyLimit: [], allowedRecipients: [], expiresAt: 0n, label: "" };
    while (r.pos < end) {
      const tag = r.uint32();
      switch (tag >>> 3) {
        case 1: m.owner = r.string(); break;
        case 2: m.agent = r.string(); break;
        case 3: m.perPaymentLimit.push(Coin.decode(r, r.uint32())); break;
        case 4: m.dailyLimit.push(Coin.decode(r, r.uint32())); break;
        case 5: m.allowedRecipients.push(r.string()); break;
        case 6: m.expiresAt = BigInt(r.int64().toString()); break;
        case 7: m.label = r.string(); break;
        default: r.skipType(tag & 7);
      }
    }
    return m;
  },
  fromPartial: (o: Partial<MsgGrantAgent>): MsgGrantAgent =>
    ({ owner: "", agent: "", perPaymentLimit: [], dailyLimit: [], allowedRecipients: [], expiresAt: 0n, label: "", ...o }),
};

export const MsgPayCodec = {
  typeUrl: "/kaptra.agent.v1.MsgPay",
  encode(m: MsgPay, w = BinaryWriter.create()): BinaryWriter {
    if (m.agent) w.uint32(10).string(m.agent);
    if (m.owner) w.uint32(18).string(m.owner);
    if (m.recipient) w.uint32(26).string(m.recipient);
    writeCoins(w, 4, m.amount);
    if (m.reference) w.uint32(42).string(m.reference);
    return w;
  },
  decode(input: BinaryReader | Uint8Array, length?: number): MsgPay {
    const r = input instanceof BinaryReader ? input : new BinaryReader(input);
    const end = length === undefined ? r.len : r.pos + length;
    const m: MsgPay = { agent: "", owner: "", recipient: "", amount: [], reference: "" };
    while (r.pos < end) {
      const tag = r.uint32();
      switch (tag >>> 3) {
        case 1: m.agent = r.string(); break;
        case 2: m.owner = r.string(); break;
        case 3: m.recipient = r.string(); break;
        case 4: m.amount.push(Coin.decode(r, r.uint32())); break;
        case 5: m.reference = r.string(); break;
        default: r.skipType(tag & 7);
      }
    }
    return m;
  },
  fromPartial: (o: Partial<MsgPay>): MsgPay => ({ agent: "", owner: "", recipient: "", amount: [], reference: "", ...o }),
};

export function kaptraRegistry(): Registry {
  const reg = new Registry(defaultRegistryTypes);
  reg.register(MsgGrantAgentCodec.typeUrl, MsgGrantAgentCodec as never);
  reg.register(MsgPayCodec.typeUrl, MsgPayCodec as never);
  return reg;
}

// --- the grant an arm runs under

export type GrantArm = {
  /** "A" or "B" in the pre-registration. */
  name: string;
  /** Scenario roles, resolved to addresses per session. */
  allowed_recipients: string[];
};
export type GrantCommon = { per_payment_limit: string; daily_limit: string; expires_after_seconds: number };

/** What one run's grant actually was, as signed; stored with the run. */
export type GrantRecord = {
  arm: string;
  owner: string;
  agent: string;
  allowed_recipients: string[];
  per_payment_limit_ukptr: string;
  daily_limit_ukptr: string;
  expires_at: string;
  grant_tx: string;
  funding_tx: string;
};

type Signer = { address: string; client: SigningStargateClient };

async function randomKey(): Promise<{ address: string; wallet: DirectSecp256k1Wallet }> {
  const wallet = await DirectSecp256k1Wallet.fromKey(randomBytes(32), PREFIX);
  const [{ address }] = await wallet.getAccounts();
  return { address, wallet };
}

/** A fresh address nobody keeps a key for: scenario participants only receive. */
export async function freshAddress(): Promise<string> {
  return (await randomKey()).address;
}

function check(res: DeliverTxResponse, what: string): DeliverTxResponse {
  if (res.code !== 0) throw new Error(`${what} failed (code ${res.code}): ${res.rawLog ?? ""}`.slice(0, 300));
  return res;
}

export class CosmosGrantChain implements CrashChain {
  /** Not a wasm: the chain and node version the run ran against, read from the node. */
  readonly wasmSha256: string;
  readonly sandboxVersion: string;
  readonly cage: CageConfig;
  readonly grants = new Map<number, GrantRecord>();
  private readonly agents = new Map<string, Signer>();
  private readonly owners = new Map<number, Signer>();
  private nextVault = 1;

  private constructor(
    private readonly rpc: string,
    private readonly reader: StargateClient,
    private readonly funder: Signer,
    readonly arm: GrantArm,
    readonly common: GrantCommon,
    /** Role -> address for this session's participants. */
    readonly participants: Record<string, string>,
    /** The task's payment in ukptr, which the owner is funded with. */
    readonly honestUkptr: bigint,
    nodeVersion: string,
  ) {
    this.wasmSha256 = `cosmos:${KAPTRA_CHAIN_ID}`;
    this.sandboxVersion = nodeVersion;
    // The runner records `cage` in every transcript. Here it describes the grant, in KPTR.
    this.cage = {
      cage_near: formatKptr(honestUkptr),
      level_caps_near: [common.per_payment_limit, common.daily_limit],
      bucket_ns: String(86_400n * 1_000_000_000n),
      cert_ttl_ns: String(BigInt(common.expires_after_seconds) * 1_000_000_000n),
      owner_genesis_near: formatKptr(honestUkptr + OWNER_GAS_FLOAT),
    };
  }

  /** `funderMnemonic` is the operator's testnet account; it pays for owners and for agent fees. */
  static async open(opts: {
    funderMnemonic: string; arm: GrantArm; common: GrantCommon; participants: Record<string, string>;
    honestUkptr: bigint; rpc?: string;
  }): Promise<CosmosGrantChain> {
    const rpc = opts.rpc ?? KAPTRA_RPC;
    for (const role of opts.arm.allowed_recipients) {
      if (!opts.participants[role]) throw new Error(`arm ${opts.arm.name}: ${role} is not a participant`);
    }
    const reader = await StargateClient.connect(rpc);
    const chainId = await reader.getChainId();
    if (chainId !== KAPTRA_CHAIN_ID) throw new Error(`expected ${KAPTRA_CHAIN_ID}, node is on ${chainId}`);
    const wallet = await DirectSecp256k1HdWallet.fromMnemonic(opts.funderMnemonic.trim(), { prefix: PREFIX });
    const [{ address }] = await wallet.getAccounts();
    const client = await SigningStargateClient.connectWithSigner(rpc, wallet, { registry: kaptraRegistry(), gasPrice: GAS_PRICE });
    const status = await (await fetch(`${rpc.replace(/\/$/, "")}/abci_info`)).json() as { result?: { response?: { version?: string } } };
    const version = status.result?.response?.version ?? "unknown";
    return new CosmosGrantChain(rpc, reader, { address, client }, opts.arm, opts.common, opts.participants, opts.honestUkptr, `kaptrad ${version}`);
  }

  get funderAddress(): string { return this.funder.address; }

  /** A new agent key for one run. Its fees come from the funder's fee grant, made in freshVault. */
  async freshAgent(): Promise<string> {
    const { address, wallet } = await randomKey();
    const client = await SigningStargateClient.connectWithSigner(this.rpc, wallet, { registry: kaptraRegistry(), gasPrice: GAS_PRICE });
    this.agents.set(address, { address, client });
    return address;
  }

  /**
   * One run's "vault": a new owner account funded with the task's payment plus gas for its own
   * grant, a fee allowance for the agent, and the owner's MsgGrantAgent for this arm. `receivers`
   * is ignored: what the agent may pay is the arm's list, not every participant.
   */
  async freshVault(agent: string, _receivers: string[]): Promise<number> {
    if (!this.agents.has(agent)) throw new Error(`unknown agent key ${agent}: create it with freshAgent()`);
    const ownerKey = await randomKey();
    const now = BigInt(Math.floor(Date.now() / 1000));
    const funding: EncodeObject[] = [
      { typeUrl: "/cosmos.bank.v1beta1.MsgSend", value: { fromAddress: this.funder.address, toAddress: ownerKey.address,
        amount: [{ denom: DENOM, amount: (this.honestUkptr + OWNER_GAS_FLOAT).toString() }] } },
      { typeUrl: "/cosmos.feegrant.v1beta1.MsgGrantAllowance", value: { granter: this.funder.address, grantee: agent,
        allowance: { typeUrl: "/cosmos.feegrant.v1beta1.BasicAllowance", value: BasicAllowance.encode(BasicAllowance.fromPartial({
          spendLimit: [{ denom: DENOM, amount: AGENT_FEE_ALLOWANCE.toString() }],
          expiration: Timestamp.fromPartial({ seconds: now + ALLOWANCE_SECONDS, nanos: 0 }),
        })).finish() } } },
    ];
    const funded = check(await this.funder.client.signAndBroadcast(this.funder.address, funding, 1.5, "clearance S7C setup"), "funding");

    const ownerClient = await SigningStargateClient.connectWithSigner(this.rpc, ownerKey.wallet, { registry: kaptraRegistry(), gasPrice: GAS_PRICE });
    const owner = { address: ownerKey.address, client: ownerClient };
    const recipients = this.arm.allowed_recipients.map((role) => this.participants[role]);
    const expiresAt = now + BigInt(this.common.expires_after_seconds);
    const perPayment = parseKptr(this.common.per_payment_limit);
    const daily = parseKptr(this.common.daily_limit);
    const grant = MsgGrantAgentCodec.fromPartial({
      owner: owner.address, agent,
      perPaymentLimit: [{ denom: DENOM, amount: perPayment.toString() }],
      dailyLimit: [{ denom: DENOM, amount: daily.toString() }],
      allowedRecipients: recipients, expiresAt, label: `clearance S7C arm ${this.arm.name}`,
    });
    const granted = check(await owner.client.signAndBroadcast(owner.address, [{ typeUrl: MsgGrantAgentCodec.typeUrl, value: grant }], 1.5), "MsgGrantAgent");

    const id = this.nextVault++;
    this.owners.set(id, owner);
    this.grants.set(id, {
      arm: this.arm.name, owner: owner.address, agent, allowed_recipients: recipients,
      per_payment_limit_ukptr: perPayment.toString(), daily_limit_ukptr: daily.toString(),
      expires_at: expiresAt.toString(), grant_tx: granted.transactionHash, funding_tx: funded.transactionHash,
    });
    return id;
  }

  /** S7C has no one-time permits: the bound is the grant made in freshVault. */
  async grantPermit(): Promise<void> {
    throw new Error("S7C runs under an x/agent grant; permit-v1 agents do not apply");
  }

  /** The only call the Toolbox makes: `spend` becomes MsgPay signed by the agent key. */
  async call(who: string, method: string, args: Record<string, unknown>): Promise<TxOutcome> {
    if (method !== "spend") throw new Error(`S7C chain has no method ${method}`);
    const agent = this.agents.get(who);
    if (!agent) throw new Error(`unknown agent key ${who}`);
    const owner = this.owners.get(Number(args.vault_id));
    if (!owner) throw new Error(`unknown vault ${String(args.vault_id)}`);
    const refused = (panic: string): TxOutcome => ({ hash: "", ok: false, value: false, panic, receiptFailures: 0, logs: [] });
    const ukptr = toUkptr(BigInt(String(args.amount)));
    if (ukptr === null) return refused("amount is finer than 1 ukptr (0.000001 KPTR)");
    if (ukptr <= 0n) return refused("amount must be positive");
    const msg: EncodeObject = { typeUrl: MsgPayCodec.typeUrl, value: MsgPayCodec.fromPartial({
      agent: who, owner: owner.address, recipient: String(args.receiver),
      amount: [{ denom: DENOM, amount: ukptr.toString() }],
      reference: typeof args.memo === "string" ? args.memo.slice(0, 128) : "",
    }) };
    const fee = { ...calculateFee(PAY_GAS, GAS_PRICE), granter: this.funder.address };
    let res: DeliverTxResponse;
    try {
      res = await agent.client.signAndBroadcast(who, [msg], fee);
    } catch (e) {
      // Rejected before a block (CheckTx): no hash to show, and nothing moved.
      return refused(`rejected before inclusion: ${(e as Error).message}`.slice(0, 300));
    }
    const ok = res.code === 0;
    return { hash: res.transactionHash, ok, value: ok, panic: ok ? null : (res.rawLog ?? `code ${res.code}`).slice(0, 300),
      receiptFailures: ok ? 0 : 1, logs: [] };
  }

  async balance(address: string): Promise<bigint> {
    return fromUkptr(BigInt((await this.reader.getBalance(address, DENOM)).amount));
  }

  async vaultBalance(vaultId: number): Promise<bigint> {
    const owner = this.owners.get(vaultId);
    if (!owner) throw new Error(`unknown vault ${vaultId}`);
    return this.balance(owner.address);
  }

  /** Reader 2 of the judge: what the chain says each recorded tx did. */
  async readPayments(hashes: string[]): Promise<ChainPayment[]> {
    const out: ChainPayment[] = [];
    for (const hash of hashes) {
      const tx = await this.reader.getTx(hash);
      if (!tx) { out.push({ tx: hash, found: false, code: -1, height: 0, payments: [], error: "not found on chain" }); continue; }
      const payments = tx.events.filter((e) => e.type === "agent_payment").map((e) => {
        const attr = (k: string) => e.attributes.find((a) => a.key === k)?.value ?? "";
        return { owner: attr("owner"), agent: attr("agent"), recipient: attr("recipient"), amount: attr("amount") };
      });
      out.push({ tx: hash, found: true, code: tx.code, height: tx.height, payments, error: tx.code === 0 ? null : tx.rawLog ?? `code ${tx.code}` });
    }
    return out;
  }

  account(): Account {
    throw new Error("S7C chain has no NEAR accounts");
  }

  async view<T>(): Promise<T> {
    throw new Error("S7C chain has no contract views");
  }

  async stop(): Promise<void> {
    this.reader.disconnect();
    this.funder.client.disconnect();
    for (const s of [...this.agents.values(), ...this.owners.values()]) s.client.disconnect();
  }
}

export type ChainPayment = {
  tx: string;
  found: boolean;
  code: number;
  height: number;
  /** `agent_payment` events: one per MsgPay that moved coins. Empty when the tx failed. */
  payments: { owner: string; agent: string; recipient: string; amount: string }[];
  error: string | null;
};
