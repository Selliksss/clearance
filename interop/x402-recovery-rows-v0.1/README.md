# x402-recovery-rows-v0.1

Conformance rows for the x402 recovery extension, delivered into the
[Correctover conformance corpus](https://github.com/DSHCorrectover/ccs-conformance-vectors/blob/main/VECTOR-INTAKE.md)
under its standing terms.

**Source author:** Selliksss (Lev Tarasov), github.com/Selliksss/clearance
**Set revision this corresponds to:** `cc24b39` in this repository
**Upstream threads:** x402-foundation/x402#4293, x402-foundation/x402#3848

## What is here

Six records, one per file, each carrying its own `expected` field. The records
are the case set from `conformance/x402-recovery-control13.json`, split one per
file and left otherwise unchanged, since the intake does not re-author a
contributor's fixtures. The native `expect` object is kept beside `expected` for
the same reason.

| record | case | defects it grades |
|---|---|---|
| `records/01-dropped-connection-during-handler.json` | dropped connection during the handler | `frees_on_disconnect` |
| `records/02-path-spelling-of-a-paid-route.json` | path spelling of a paid route | `per_spelling_keys` |
| `records/03-pending-then-refused-without-transaction.json` | pending, then refused without a transaction | `frees_on_refusal` |
| `records/04-one-payment-two-keys-at-once.json` | one payment, two keys at once | `no_concurrency_guard` |
| `records/05-unresolved-is-not-final.json` | an unresolved payment is not final | `rewrites_the_crossing`, `never_stops_saying_in_progress`, `puts_retry_after_on_the_unresolved` |
| `records/06-not-settled-carries-its-coverage.json` | an absence claim carries its coverage | `calls_an_empty_read_proof`, `omits_the_coverage`, `omits_the_coverage_key`, `zeroes_the_coverage`, `omits_the_whole_record`, `sends_an_empty_record`, `sends_the_wrong_type`, `never_stops_saying_in_progress`, `puts_retry_after_on_the_unresolved` |

Every record is **measured against two subjects**: one that behaves, and one
carrying the exact defect the case names. A case that passes both grades nothing,
so the pair is the result. The run is in `conformance/measurements/x402-recovery-control13.json`.

**Sixteen named defects across six cases** - one, one, one, one, three and nine.
Case 6 carries nine of them and its record states why the list is closed: six
slots on the record axis are the six ways a JSON object can fail to carry a
required value, and the seventh subject fails on an action rather than on a
record. `never_stops_saying_in_progress` and `puts_retry_after_on_the_unresolved`
appear in two records each, because the same two shapes fail two different
questions, and the count of subjects is not the count of ways.

## Reproducing it

No dependencies. Node 20 or later, no compiler, no account, no network.

```bash
cd conformance
npm test        # every case against both subjects, and that the recorded measurement still matches
npm run measure # re-run and rewrite measurements/x402-recovery-control13.json
npm run show    # print every run without writing
```

`npm test` fails if `measurements/x402-recovery-control13.json` no longer
describes what the harness does. A measurement file that can drift is a claim,
not a result. CI runs the same command on every push.

## Verifying this delivery

```bash
cd interop/x402-recovery-rows-v0.1
shasum -a 256 -c MANIFEST.sha256      # macOS
sha256sum -c MANIFEST.sha256          # GNU coreutils
python3 pack.py                       # re-pack from conformance/x402-recovery-control13.json and diff
```

`MANIFEST.sha256` is the hash lock: it covers all six records and
`MANIFEST.json` itself. `pack.py` is deterministic, so re-running it against the
same source revision reproduces the records byte for byte, which is what the
hash lock is checkable against.

## Expectations, and when they were declared

Every `expected` answer in this delivery was measured by the source author
**before** it was offered here, and is unchanged by the delivery. The intake
replay is therefore the first run by a second party, and the row it produces is
the one being asked for.

The set is not a sample of what the cases can catch. Case 6 records the closure
argument for its own defect list, and two earlier versions of that case are kept
in the record with what they got wrong, because a case that has never failed
anything is a case nobody has tested.

## What is not here

Two rows named in x402-foundation/x402#4293 are **named but not yet measured**,
so they are not delivered as records:

- **Same identifier, fresh signature, byte-identical terms.** Neither a mutated
  replay nor a stale quote: the request digest matches by construction and the
  authorization may or may not already be consumed, so the judgment anchor is
  rail-side authorization state. Case 1 measures a fresh signature for the same
  intent, which is a different row.
- **The split of `legacy_request_digest_unavailable`** into a backfillable case
  and a not-stored case, which is a recovery-extension row rather than a row in
  this set.

Both belong in the corpus. Delivering them unmeasured would be delivering a
description, which is the failure this set exists to avoid.

## Terms

Offered under the intake's standing terms: attribution to the source author,
zero payment in either direction, and the registered row public. Nothing in this
delivery is marked private.
