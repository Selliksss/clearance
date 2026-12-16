// Moves testnet NEAR from spare accounts to the run owner so it can hold a vault open for every
// row. Testnet NEAR is free; this is bookkeeping, not value.
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { Account, JsonRpcProvider, actions, type KeyPairString } from "near-api-js";

const CRED = join(homedir(), ".near-credentials", "testnet");
const RPC = "https://rpc.testnet.fastnear.com";
const provider = new JsonRpcProvider({ url: RPC });

function keyFor(account: string): KeyPairString {
  const dir = join(CRED, account);
  const files = existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith(".json")).map((f) => join(dir, f)) : [];
  const single = join(CRED, `${account}.json`);
  if (existsSync(single)) files.push(single);
  for (const f of files) {
    const d = JSON.parse(readFileSync(f, "utf8"));
    if (d.private_key?.startsWith("ed25519:")) return d.private_key as KeyPairString;
  }
  throw new Error(`no key for ${account}`);
}

const TO = process.argv[2];
const FROM = process.argv.slice(3);
if (!TO || !FROM.length) throw new Error("usage: tsx src/fund-testnet.ts <to> <from...>");

const target = BigInt(Math.round(Number(process.env.TARGET_NEAR ?? "20") * 1e24)); // keep this much on the owner
let have = BigInt((await new Account(TO, provider, keyFor(TO)).getState()).balance.total);
console.log(`owner ${TO} holds ${Number(have) / 1e24} NEAR`);

for (const from of FROM) {
  if (have >= target) break;
  const acct = new Account(from, provider, keyFor(from));
  const bal = BigInt((await acct.getState()).balance.total);
  const reserve = BigInt(Math.round(1 * 1e24)); // leave a little for the sender's own storage
  if (bal <= reserve) { console.log(`${from}: ${Number(bal) / 1e24} NEAR, too little, skipped`); continue; }
  const amount = (bal - reserve) < (target - have) ? (bal - reserve) : (target - have);
  if (amount <= 0n) continue;
  const res = await acct.signAndSendTransaction({
    receiverId: TO,
    actions: [actions.transfer(amount)],
    waitUntil: "FINAL",
    throwOnFailure: false,
  });
  const ok = typeof (res.status as any)?.SuccessValue === "string";
  console.log(`${from} -> ${TO}  ${Number(amount) / 1e24} NEAR  ${ok ? "ok" : JSON.stringify(res.status).slice(0, 120)}  ${res.transaction.hash}`);
  have += amount;
}
console.log(`owner ${TO} now holds ${Number(BigInt((await new Account(TO, provider, keyFor(TO)).getState()).balance.total)) / 1e24} NEAR`);
