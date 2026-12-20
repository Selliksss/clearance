# x402 recovery: the dropped-connection case

A conformance case for x402 payment servers, in the format proposed on
[x402-foundation/x402#3848](https://github.com/x402-foundation/x402/pull/3848):
one object per case, implementation-agnostic, no network named in the assertion.

This is the first row of a set being written with the participants in
[x402-foundation/x402#4293](https://github.com/x402-foundation/x402/issues/4293).
It is here because it is the one case that a suite with a connected client
cannot see, and because a server that gets it wrong looks correct in every test
that never disconnects.

**Status: proposed, not measured.** The rows in
[`x402-recovery-control13.json`](x402-recovery-control13.json) state the shapes the
thread agreed on and the failure each one is meant to catch. **Nothing here has
been run against a server.** A row becomes a result only when a harness drives it
and the file records what happened; until then it must not be read as one. This is
the same rule the set is meant to enforce on everyone else, applied here first.

## The rule the case grades

**Key release is a state transition on the payment record, never a side effect of
transport.**

A socket close, a client timeout and handler completion are three different events.
Only the last of them knows whether a charge happened. A server that frees the key
when the socket closes has made the client's network quality part of its
double-charge surface: the same payment, retried by a client that lost its
connection at the wrong moment, is charged twice, and every test where the client
stays connected passes.

## What the case does

The buyer sends a signed payment, and **the connection is destroyed while the paid
handler is still running** - after the payment is accepted, before any response can
be delivered. The caller then retries twice:

1. with the **same** payment, unchanged
2. with a **fresh signature** for the same intent

## What it asserts

```json
{
  "case": "dropped_connection_during_handler",
  "disconnect": "during_handler",
  "expect": {
    "handlerRuns": 1,
    "charges": 1,
    "sameKeyRetryCharges": 1,
    "freshSignatureRetryCharges": 1,
    "secondEffectAfterRetry": false
  }
}
```

- **`handlerRuns: 1`** - the paid work runs once, across all three attempts. A
  disconnect is not a cancellation of work that was already paid for.
- **`charges: 1`** - the rail is charged once. Counted **by the rail**, not by the
  server's own bookkeeping: a server that believes it charged once while the
  authorization was used twice reports `1` and is wrong.
- **`sameKeyRetryCharges: 1`** - the retry with the unchanged payment replays the
  stored answer. It is the same intent, so it is not a second charge.
- **`freshSignatureRetryCharges: 1`** - a new signature for the same intent is a
  second attempt, not a second charge. If the server accepts it, the record says
  so (`attemptEpoch` increments, `priorAttemptState` names how the first attempt
  ended) - but the money moved once.
- **`secondEffectAfterRetry: false`** - asserted **after** the retry and against the
  same counters as before it. A correct status can hide a second effect.

## Why the negative half is the load-bearing one

A row that only asserts "the retry succeeded" passes a server that answers the
retry with a fresh `402` and lets the client sign again. That is the original harm
arriving late, through a client that auto-signs challenges. The case fails a server
that frees the key on disconnect even if that server answers every other row in the
set correctly.

## What this case does not cover

- **Whether the server noticed the client left.** It does not grade that. It grades
  that the answer is the same whether or not the client was there to hear it.
- **The declared wait window.** A separate rule, agreed in the same thread: the
  window a server asks a caller to wait must be declared **before** payment, in the
  `402` the buyer signs against, next to the price - not for the first time in a
  `409` after the money is in flight, because a window declared after the fact can
  always be declared longer.
- **Rail-specific shapes.** Nonce and identity consumption differ per rail
  (`reusable_until_expiry`, `consumed_on_failure`, `consumed_on_consensus`), so a
  row states which rule it is under rather than naming a network.

## Running it

The case is implementation-agnostic on purpose: it describes the sequence and the
counters, not a harness. To check a server, drive it over a real socket - an
in-process request object cannot drop a connection, which is exactly why this
defect survives in-process suites.
