# Nevermined payments SDK: single-use enforcement does not hold on streaming endpoints

**Grade:** live defect, no direct loss. **Sent:** 19 November 2026, with the finding and a runnable proof, as an offer of a paid run rather than as a disclosure, so no window was named at the time. **Notice at publication:** 23 days. **Answered:** no. **Fix status:** none.

## What the package is

`nevermined-io/payments` is the Nevermined payments SDK, version 1.15.0. Its x402 v3 support advertises that an access token is consumed by the first settlement.

## The finding

The guarantee does not hold on a streaming endpoint, which is the common case for agents.

The seller-side guard that records a token as spent is keyed on the token string as it arrived, rather than on the signed authorization inside it. The envelope around that authorization is not covered by the signature, so more than one string decodes to the same signed authorization and the same nonce. A token that has already been spent is therefore not recognised as spent.

On a streaming endpoint the paid content is delivered before settlement can reject anything, so the replay is not stopped downstream either.

The result is that a seller can deliver paid content more than once against a single authorization. The loss falls on the seller, not on the buyer.

## What is withheld

The transformation that turns one token string into another. Naming it would hand a working method for taking content without paying, and the finding can be understood, and fixed, without it. The property that fails is described above in full: the guard is keyed on the string rather than on the signature.

## What would close it

Key the spent-token guard on the signed authorization and its nonce rather than on the serialized token, and canonicalise the token before it is compared. On streaming endpoints, do not deliver before settlement.

## How this page can be disputed

By the rules in [Publishing a finding, and disputing one](/disclosure): a commit that closes the path, a re-run that no longer reaches it, evidence that the run was flawed, or a checkable reason the finding sits outside what the run claimed. An assertion without one of those does not change this page, and it will be quoted here if it is made.
