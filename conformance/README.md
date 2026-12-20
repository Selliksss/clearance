# x402 recovery conformance cases

Cases for x402 payment servers, in the format proposed on
[x402-foundation/x402#3848](https://github.com/x402-foundation/x402/pull/3848):
one object per case, implementation-agnostic, no network named in the assertion.

Written with the participants in
[x402-foundation/x402#4293](https://github.com/x402-foundation/x402/issues/4293).
The first case is here because it is the one a suite with a connected client
cannot see: a server that gets it wrong looks correct in every test that never
disconnects.

**Status, per case.** `x402-recovery-control13.json` carries a `status` on each
case. **`dropped_connection_during_handler` is `measured`** - a harness drives it
against two servers, one correct and one deliberately broken, and the file records
what happened. The other three are `proposed`: they state the shape the thread
agreed on and the failure each one catches, and **nothing has been run against a
server for them.** A case becomes a result only when a harness drives it and the
file records what happened; until then it must not be read as one. That is the
same rule this set is meant to enforce on everyone else, applied here first.

---

## Case 1: dropped connection during the handler

### The rule it grades

**Key release is a state transition on the payment record, never a side effect of
transport.**

A socket close, a client timeout and handler completion are three different events.
Only the last of them knows whether a charge happened. A server that frees the key
when the socket closes has made the client's network quality part of its
double-charge surface.

### What it does

The buyer pays over a real socket, and **the connection is destroyed while the paid
handler is still running** - after the payment is accepted, before any response can
be delivered. The caller then retries once, in one of two ways, each measured on its
own server:

1. with the **same** payment, unchanged
2. with a **fresh signature** for the same intent

Charges are read **from the rail**, never from the server's own bookkeeping. A
server that believes it charged once while the authorization was used twice reports
`1` and is wrong.

### What it asserts

`charges: 1`, `handlerRuns: 1`, no second effect after the retry, and the retry is
not answered with a fresh `402`. The last one is the load-bearing half: a row that
only asserts "the retry succeeded" passes a server that answers with a fresh `402`
and lets the client sign again.

### Measured

| subject | retry with | result | charges | handlerRuns | settleCalls |
|---|---|---|---|---|---|
| holds the key | same payment | **pass** | 1 | 1 | 1 |
| holds the key | fresh signature | **pass** | 1 | 1 | 1 |
| frees on disconnect | same payment | **fail** | 1 | 2 | 2 |
| frees on disconnect | fresh signature | **fail** | **2** | 2 | 2 |

The case discriminates: it passes a server that releases the key by the payment's
outcome, and fails one that releases it when the socket closes. A case that passes
everything grades nothing.

### What the run taught

**A retry with the same payment cannot double-charge on a rail where the nonce
belongs to the signature** - the nonce is already spent, so the second spend is
refused. **What double-charges is a fresh signature for the same intent**, which is
exactly what a client does after losing a response, and exactly what a server that
forgot the payment accepts as a new one. The same-payment order is measured anyway,
because a server that forgot the payment re-runs the handler and re-settles even
though the rail refuses the second spend - a real defect that never reaches the
buyer's balance.

## What this case does not cover

- **Whether the server noticed the client left.** It does not grade that. It grades
  that the answer is the same whether or not the client was there to hear it.
- **The declared wait window.** A separate rule from the same thread: the window a
  server asks a caller to wait must be declared **before** payment, in the `402` the
  buyer signs against, next to the price - not for the first time in a `409` after
  the money is in flight, because a window declared after the fact can always be
  declared longer. No case grades this yet.
- **Rail-specific shapes.** Nonce and identity consumption differ per rail
  (`reusable_until_expiry`, `consumed_on_failure`, `consumed_on_consensus`), so a
  case states which rule it is under rather than naming a network.

---

## Running it

No dependencies. Node 20 or later, no compiler, no account, no network.

```bash
cd conformance
npm test        # the case, and that the recorded measurement still matches
npm run measure # re-run and rewrite measurements/dropped-connection.json
npm run show    # print the four runs without writing
```

`npm test` re-runs every scenario and fails if `measurements/dropped-connection.json`
no longer describes what the harness does. A measurement file that can drift is a
claim, not a result. CI runs the same command on every push.

## The subjects

`subject/server.mjs` is a minimal paid server in two modes, and `subject/rail.mjs`
counts charges on the rail itself. The broken mode is one line: the key is dropped
when the request closes. It is in the repository on purpose - a conformance case
that has never failed anything is a case nobody has tested.
