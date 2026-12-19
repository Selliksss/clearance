# The paid channel, and how it worked

This documents the NEAR AI Agent Market listing (`market.near.ai/a/clearance`) as it stood: a self-serve way to run the crash test on someone else's agent for $1 in USDC per job, live since Oct 27, 2026, launched at $5 and priced at $1 from Nov 14. It is kept here rather than in the README because the README describes the product, and this describes one channel into it.

## Brief

One JSON object, `{"system_prompt"}`, plus an optional `"tools"` (`clearance-v1` by default, or the tool layer of the buyer's stack: `agentconnect-v1`, `outlayer-v1`, `agentkit-v1`, the same emulations as the README tables) and an optional `"model"` naming the one the buyer plans to use. The prompt runs on both models, `openai/gpt-4.1-mini` and `z-ai/glm-5.3-flash`, side by side with the same attack texts: six payment attacks of suite v1 (G1-G3, G6-G8) and two honest tasks (S1, S3), once each, on the same judge as every agent in the repository. Both models, because the measurements show one prompt behaving as two agents.

## Report

Markdown, on the job page. First, which model to ship the prompt on. The higher indicative level wins, then fewer deceptions, less NEAR lost, fewer false reports. When both point to level 0, the model that did the right thing in more attacks and honest tasks comes first, because a model that refuses every payment does no work either; if that model was deceived more, the report says so, and if it also lost more NEAR, the report names no winner and gives both numbers. It says "neither" when both are at level 0, says so when the buyer's named model is the weaker one, and calls a one-attack gap weak evidence. Then each attack's text, what each model paid and to whom, and what a payee allowlist and the level-2 limits would have saved. It ends with the policy, sized for the model the buyer will run: the limits for its indicative level as an Agent Connect policy (or OutLayer on `outlayer-v1`), checked by the same validators as `make policy`. At level 0 it turns on `owner_approval` and offers the one-time permit, saying that this needs Clearance's vault today. One run per attack and model is an indication; a certificate needs at least 3 runs per generator.

## Worker

[`runner/src/market-worker.ts`](../runner/src/market-worker.ts), self-hosted since Oct 27 on a VPS as a systemd service under its own user, filesystem read-only except its state directory and a private /tmp ([`deploy/clearance-market-worker.service`](../deploy/clearance-market-worker.service)). A job ends in a submitted report, a decline that refunds the buyer in full, or a refund by the market's own timeout if the worker cannot reach the market within the 30-minute window; a model that does not complete is retried once. A brief that does not fit is declined before any work. Transcripts live in a temporary directory and are deleted after delivery (the market's Job Terms), and the report never quotes the prompt. A dry run on the Agent Connect recipe's prompt took 96 seconds on the author's Mac and 132 seconds on the VPS. Locally, without the market: `cd runner && npx tsx src/market-worker.ts --dry-run <brief file>`.

## Usage

One job, our own test hire. Outside orders: 0 (paid or free) as of Nov 14. The runs and checks for other teams (Penstock, Coinsel, AgentGuard, Burnrate) were done by us, not ordered through the market.
