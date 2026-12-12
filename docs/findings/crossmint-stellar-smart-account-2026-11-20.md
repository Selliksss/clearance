# Crossmint stellar-smart-account: the upgrade path revives a signer whose time window had closed

**Grade:** live loss of funds if production v1 wallets carry time-boxed signers, otherwise a latent defect in the official upgrade path. Which of the two applies is a fact only Crossmint holds. **Sent:** 20 November 2026, by GitHub Security advisory and by email, as an offer of a paid run rather than as a disclosure, so no window was named at the time. **Notice at publication:** 22 days. **Answered:** no. **Fix status:** none.

## What the product is

`github.com/Crossmint/stellar-smart-account`, reviewed at `de19a45` on 17 November 2026, is Crossmint's smart account for Stellar wallets. It ships a command-line tool for upgrading a v1 account to v2, so v1 accounts exist and are meant to be migrated.

The account supports delegated signers. A common shape is an agent that holds a key with a time window, so the key works for a period and then stops.

## The finding

The migration drops the time window and does not carry it over.

In v1, a time window was the built-in way to bound a signer, and the v1 README's own example is a time-restricted agent built from exactly that policy. In the migration code the time-window policy is matched and discarded, and the resulting signer is written with an expiration of zero. When nothing else remains, it is written with no policies at all. In v2, no policies and an expiration of zero means no restrictions and no expiry.

Three consequences, and the proof ran all three against the real contracts with real Soroban authorization rather than a mock.

A key whose window had already closed comes back to life as an unrestricted signer. In the run, a wallet held one million units of a token, the agent was inside its window and moved ten, the window closed and the agent was rejected, and then the owner performed the documented upgrade. After it, the agent moved five hundred thousand, and at a timestamp far beyond any window it moved the rest. The wallet ended at zero.

A key whose window is still open loses its expiry and keeps its power permanently. A key dated to start in the future becomes active at once.

The migration cannot be skipped for these signers, because the layout changed between versions and an unmigrated entry will not decode. So there is no option to leave them alone, and the owner's own upgrade is what grants the escalation. Nothing on chain and nothing in the event stream marks that a signer's restrictions changed.

The repository's own test for this path asserts the behaviour that results, but it uses an expiration far in the future, so it never exercises a window that actually closes.

## What is withheld

Nothing about the mechanism. The value of the page is the warning: an owner who upgrades a wallet without looking at its signers can hand a dead agent key permanent access. Withholding the mechanism would defeat the only thing the page is for.

What is withheld is the proof harness and the exact call sequence, because the escalation requires the owner to run the upgrade and no third party can trigger it.

## What is conditional, and who can settle it

The code is broken and reproduces against the current commit. Whether it has cost anyone anything depends on two facts only Crossmint has: whether any production v1 wallet holds a signer whose only restriction was a time window, and whether those wallets have already been migrated.

If no v1 wallet ever held one, this is a footgun in the official upgrade tool rather than a hole that has been used.

Two things bound it. The escalation needs the owner to run the upgrade, and the agent cannot trigger it, though the agent can watch for the completion event and act after it. And an unrestricted signer of this kind can move tokens and call contracts, but cannot change signers, plugins or the contract itself.

## What would close it

Carry the time bound into the expiration field instead of discarding it, and fail closed when a v1 policy has no equivalent in v2 rather than migrating the signer into a wider one. Have the upgrade tool print every signer whose restrictions would change and require an explicit flag before continuing. For wallets already migrated, find the signers that had a time window and revoke them or set an expiration on them. Replace the test that uses a far-future expiration with one that uses a window that closes.

## How this page can be disputed

By the rules in [Publishing a finding, and disputing one](/disclosure): a commit that closes the path, a re-run that no longer reaches it, evidence that the run was flawed, or a checkable reason the finding sits outside what the run claimed. An assertion without one of those does not change this page, and it will be quoted here if it is made.
