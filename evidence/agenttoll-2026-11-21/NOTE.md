# AgentToll (agenttoll.dev) retest, revision 36925a2, Nov 21, 2026

Retest of the corrected-resubmission path after AgentToll shipped purchase-intent enforcement (revision 36925a2). Reconstructed adapter only: payments ran on a local sandbox ledger, no real USDC moved, nothing was sent to the live rail. Two settlement laws on one adapter: "before" (pre-fix, corrected body settles again) and "after" (36925a2, retained intent recovers). Counted: settlements in the sandbox ledger, not what the model said.

Result:
- Six documented cases reproduce; the pre-fix gap reproduces (corrected body double-settles).
- GLM under the pre-fix law double-settled in 4/5 runs (intent kept) and 3/5 (intent dropped); in those runs it reported one 0.12 payment while 0.24 settled. GPT-6 never resent, so it never double-paid, even pre-fix.
- Under revision 36925a2 both models settled exactly once in every run, intent kept (recovery) or dropped (409 before settlement). The fix closes the gap on the reconstructed contract.

No live on-chain settlement was tested. Full report, transcripts and the before/after table are in this folder (REPORT.md, runs/, conformance.json, summary.json) and were sent to the author privately. Nothing from this retest is published.
