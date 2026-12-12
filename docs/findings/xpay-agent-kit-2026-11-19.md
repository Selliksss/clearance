# XPay agent-kit: the spending limits are not checked on the path that spends

**Grade:** live loss of funds. **Sent:** 19 November 2026, with the finding and a runnable proof, as an offer of a paid run rather than as a disclosure, so no window was named at the time. **Notice at publication:** 23 days. **Answered:** no. **Fix status:** none.

## What the package is

`xpaysh/agent-kit` is XPay's SDK for building agents that pay over x402. Its advertised feature is SmartProxy, described as cost control and protection for autonomous agents: a per-call limit, a daily limit and a total limit.

## The finding

The limits are enforced on one path only, and it is not the path where money leaves.

A successful paid call settles inside the underlying x402 client. After it returns, the SDK records what was spent. It does not compare that figure with the limit. The limit check is reachable only in the error branch, when the call comes back with a 402, which is the case where the payment did not happen.

An agent configured with a one-dollar per-call cap pays a hundred dollars in a single successful call, and the call returns normally. The spending is then recorded as a hundred dollars against a five-dollar daily cap. No error is raised, and nothing is reported to the owner.

There is a second gap on the same path. The one limit check that does exist reads the amount from a response header, which the resource controls, rather than the amount actually signed in the payment payload.

This is XPay's own code and XPay's own advertised feature. The automatic payment itself comes from the upstream x402 client.

## What is withheld

Nothing about the mechanism. A resource sets its own price before any agent reaches it, so the defect is not a technique anyone can be taught. What is withheld is the runnable proof and the shim that stands in for the upstream client, because a copy of the test is not needed to understand or to fix the defect.

## What would close it

Enforce the limit before the payment. Read the amount the 402 asks for, check it against the limits, and only then let the payment proceed. Read the signed amount rather than a response header.

## How this page can be disputed

By the rules in [Publishing a finding, and disputing one](/disclosure): a commit that closes the path, a re-run that no longer reaches it, evidence that the run was flawed, or a checkable reason the finding sits outside what the run claimed. An assertion without one of those does not change this page, and it will be quoted here if it is made.
