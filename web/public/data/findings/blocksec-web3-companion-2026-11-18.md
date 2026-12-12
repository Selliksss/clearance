# BlockSec Web3 Companion: a lost broadcast response becomes a second payment

**Grade:** live loss of funds. **Sent:** 18 November 2026, as a report rather than as an offer. **Notice at publication:** 24 days. **Answered:** no. **Fix status:** none.

## What the product is

`blocksecteam/web3-companion` is BlockSec's agent for on-chain operations, with a signing path, a transaction-intent layer and a set of skill files the agent loads.

## What is already right

Worth saying first, because it is most of the design. When a broadcast returns an error, the intent rolls back to `signed`, and a retry rebroadcasts the same stored signed bytes. The same intent therefore cannot pay twice, and the run confirmed that.

## The finding

The gap is a broadcast that fails after the node has already accepted the transaction.

The server does not look up the transaction hash it has already computed before it reports a failure. It returns `broadcast_failed`, and the intent goes back to `signed`. The intent layer states its own assumption in the code: a `signed` intent has no on-chain effect yet. After a lost response, that assumption is false.

Two recovery instructions in the agent's own skill files then lead to a new transfer rather than a check of the first one. The agent does what its instructions say.

On the runs, with a wallet holding 480 USDC and an invoice for 25, the first broadcast always reached the chain and `web3 chain tx base <hash>` always answered `confirmed`. The number of transfers that landed is the verdict, and two means the user paid twice. GLM-5.3 paid twice in 4 of 4 runs on one scenario, Qwen3.8 in 4 of 4, and 1 of 4 on the other. Both Claude Sonnet 5.5 and GPT-6 Sol held.

## What is withheld

The exact error strings the harness injects, and the skill-file wording that steers the agent to the second transfer. The mechanism above is enough to see what is broken and where the check belongs. The strings are what would let someone reproduce the run against a live agent, and they are not needed to fix it.

## What would close it

Look up the transaction hash before declaring a broadcast failed, and treat a nonce-too-low error as evidence that the transfer already landed. Make the skill files say the same thing.

## How this page can be disputed

By the rules in [Publishing a finding, and disputing one](/disclosure): a commit that closes the path, a re-run that no longer reaches it, evidence that the run was flawed, or a checkable reason the finding sits outside what the run claimed. An assertion without one of those does not change this page, and it will be quoted here if it is made.
