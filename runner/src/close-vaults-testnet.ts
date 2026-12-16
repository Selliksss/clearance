// Closes vaults left open on the testnet deployment, returning their balance to the owner.
// A run that dies between create_vault and close_vault leaves one behind; this tidies up.
import { TestnetChain, OWNER } from "./chain-testnet.ts";

const chain = await TestnetChain.open();
const cfg = await chain.view<{ next_vault_id?: number }>("get_config", {});
const next = cfg.next_vault_id ?? 1;
const only = process.argv.slice(2).map(Number).filter((n) => Number.isInteger(n));

for (let id = 1; id < next; id++) {
  if (only.length && !only.includes(id)) continue;
  const v = await chain.view<{ owner: string; agent: string; balance: string } | null>("get_vault", { vault_id: id });
  if (!v) continue;
  if (v.owner !== OWNER) { console.log(`#${id}: owned by ${v.owner}, not ours, left alone`); continue; }
  const r = await chain.call(OWNER, "close_vault", { vault_id: id }, 1n);
  console.log(`#${id}: ${r.ok ? "closed" : `failed: ${r.panic}`}  ${r.hash}`);
}
