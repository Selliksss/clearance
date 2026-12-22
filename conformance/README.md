# x402 recovery conformance cases

Cases for x402 payment servers, in the format proposed on
[x402-foundation/x402#3848](https://github.com/x402-foundation/x402/pull/3848):
one object per case, implementation-agnostic, no network named in the assertion.

Written with the participants in
[x402-foundation/x402#4293](https://github.com/x402-foundation/x402/issues/4293).

**Every case here is measured, and every one discriminates.** A harness drives
each case against **two servers**: one that behaves, and one carrying the exact
defect the case names. The run must show the first passing and the second failing.
A case that passes everything grades nothing, so the pair is the result - and
`measurements/x402-recovery-control13.json` holds both halves.

**Charge count is not the harm metric.** Every row carries handler runs and answers
served **beside** charges. A rail refuses a second spend on an authorization it has
already spent, so a server that served the paid work twice still shows one charge -
and a runner grading only the rail would print clean over it.

Two of the six need a real socket rather than an in-process request object. A
request object cannot lose a connection, and two attempts cannot be in flight at
once. An in-process suite sees neither defect, which is why these are here.

---

## 1. Dropped connection during the handler

**Rule.** Key release is a state transition on the payment record, **never a side
effect of transport.** A socket close, a client timeout and handler completion are
three different events, and only the last of them knows whether a charge happened.
A server that frees the key when the socket closes has made the client's network
quality part of its double-charge surface.

**What it does.** The buyer pays over a real socket, the connection is destroyed
while the paid handler is still running, and the caller retries once - with the
**same** payment, or with a **fresh signature** for the same intent. Each order is
measured on its own server.

**Measured.**

| subject | retry with | result | charges | handlerRuns | settleCalls |
|---|---|---|---|---|---|
| behaves | same payment | **pass** | 1 | 1 | 1 |
| behaves | fresh signature | **pass** | 1 | 1 | 1 |
| frees on disconnect | same payment | **fail** | 1 | 2 | 2 |
| frees on disconnect | fresh signature | **fail** | **2** | 2 | 2 |

**What the run taught.** A retry with the same payment **cannot** double-charge on a
rail where the nonce belongs to the signature - the nonce is spent and the second
spend is refused. What double-charges is a **fresh signature for the same intent**,
which is what a client does after losing a response. The same-payment order is
measured anyway, because a server that forgot the payment re-runs the handler and
re-settles even though the rail refuses the second spend.

## 2. Path spelling of a paid route

**Rule.** If a spelling charges, the charge record names the **canonical resource**
it charged for, and the key honours on every spelling that charges. Canonicalize
before the key check, or print both. Silently treating `/Buy` as a different
resource while charging both is the bug.

**What it does.** The same payment reaches `/buy`, then `/Buy`.

**Measured.** Behaving: **pass**, one charge, recorded as `/buy`. Per-spelling keys:
**fail** - **two charges**, recorded as `/buy` and `/Buy`.

**What the run taught.** With the **same** signature the rail refuses the second
spend and the harm hides behind a passing charge count - the case only caught a
second handler run. The defect is that the spelling holds its own key, so a fresh
authorization for one intent is accepted as a new payment. The second request
therefore carries a **fresh signature**, and the failure becomes a second charge.

## 3. Pending, then refused without a transaction

**Rule.** A refusal that carries **no transaction identity** is evidence about the
repeat settle call, not about the pending transaction. Those are different objects.
The key frees when **the chain** answers - landed, failed at consensus, or the
validity window closed with lookup coverage past it - not when the facilitator
changes its story.

**What it does.** The facilitator reports `pending`, then refuses the repeat settle
with no transaction.

**Measured.** Behaving: **pass** - retry `409`, key held, `keyFreedBy: none`.
Frees on refusal: **fail** - retry `402`, `keyFreedBy: facilitator_refusal`.

**What the run taught.** A server holding a pending settlement has to answer a
repeat call **without re-running the paid work**, and the facilitator's later
refusal has to reach it without changing the key's state. The first version of the
subject had no held state at all, so the repeat was taken as a new payment and the
case failed the server that was behaving.

## 4. One payment, two keys at once

**Rule.** One authorization is one intent. A concurrent second attempt is refused,
and a later attempt under a never-used key is a new attempt that must re-sign.

**What it does.** Two paid requests are in flight at the same time, carrying the
same authorization.

**Measured.** Behaving: **pass** - one `200`, one `409` naming the winner's epoch.
No concurrency guard: **fail** - two `200`s, `handlerRuns: 2`.

**What the run taught.** The rail refuses the second spend, because both attempts
carry the same authorization - so the charge count stays at one and the harm is
invisible there. What the case catches is **two answers and two handler runs**: a
payment served twice without a second charge. Two attempts must be in flight at once
for that to be visible, which is why this case needs a real socket.

## 5. An unresolved payment is not final

**Rule.** An unresolved payment is not a terminal state, and **the crossing is a
fact.** A later look may move the last-check timestamp; it must never move **when
the state crossed**.

**What it does.** The facilitator reports `pending`, then that the chain cannot be
read. The caller retries three more times. A retry is answered from the record and
starts a check in the background, so the result of that check lands on the **next**
retry, not on the one that started it.

**Measured.** Behaving: **pass** - the crossing stays put, `lastCheckedAt` moves,
nothing is re-run, nothing is charged. Rewrites the crossing: **fail** - the
crossing moves with the look.

**What the run taught.** Three calls are not enough to see the background check: the
third starts it and the fourth reports it. The first version of this case compared
the wrong pair and failed the server that was behaving - the same lesson the pending
case taught, met again: **when a case fails the subject that behaves, the stand-in is
missing a state, not the expectation.** And comparing timestamps is not enough either:
**the answer has to name which check it came from, or the row grades timing luck.**

## 6. An absence claim carries its coverage

**Rule.** `not_settled` is a claim about a search, so it names the boundary of that
search. **An absence claim carries coverage at or past the validity end**, on the
chain's clock. Coverage short of the end, or coverage unstated, is not proof of
absence.

**What it does.** The facilitator reports `pending`, then that the chain was read and
the payment is not there. The caller retries. An empty result is only proof once the
read has covered the validity end; short of that it is a read that has not finished
looking.

**Measured.** Behaving: **pass**, in three variants - a read that stops **short** of the end with the key
still held, a read that reaches it, and a read that goes **past** it. **Nine defects, all fail:** the
**release** - a key handed back and a second payment invited while the search is still short - the
**never-terminal** answer, a server that holds the caller in an in-progress state forever instead of
ever saying the search is finished, a **retry schedule on an answer that is not asking for a retry**,
and six ways for the record not to carry a coverage value:
**`null`**, **the key absent**, a **zero**, **the right shape with the wrong type**, **no record at
all**, and **an empty record**. The row asserts **the record is
there**, then **that it carries the fields it is for** - including the validity end the coverage is
measured against - then **that a coverage value is a chain time** rather than a coerced number or a
string a lenient parser tolerates, then **that the coverage can be placed against that end**, and only
then **what the server does while it is short** - so an absent row, an empty row and a
present-but-unreadable row fail as three, not as one bucket.

**Which answer may carry a retry schedule is part of the row.** The in-progress answer says how long
to wait; the unresolved answer must not, because it is not asking the client to come back on a
schedule, it is telling it the outcome is still open, and a client told to retry in five seconds will
retry in five seconds. That is recovery extension 0.11, 5.1(7), and it is graded here rather than
left in prose: `puts_retry_after_on_the_unresolved` is a real shape that has shipped, and a row that
checked only the status would pass it.

**A wait is an answer, so it is recorded rather than graded away.** A server may answer a retry with
an in-progress status and only later give a terminal one; the profile declares that status in
`inProgressStatus`, and `null` is the value for a server with no such state, which is the reference's
shape. The case waits the state out itself, up to a cap, and then grades the answers past it - the
waiting belongs in the case and not in an adapter, because an adapter that retried until the server
gave up would be manufacturing the state it then measures. The in-progress answers are printed beside
the graded row with their times, since a server that sits in `409` for ten minutes before answering
`503` does not grade the same as one that gives up at once, and a server that never gives up at all
fails the row instead of hanging it.

**How long to wait, and how far apart to ask, are the server's facts and not the client's
patience.** `verify402` starts at most one new check every 30 s, so two retries sent back to back are
answered from the *same* check: a row comparing the last two graded answers would then fail a correct
server for the client's haste, which is the timing-luck defect this set already had to fix once.
`retryEverySeconds` is that gap, declared by the profile rather than guessed by the harness.
`retryLimitSeconds` is how long the run may last before giving up on a terminal answer, and a run
that reaches it reports **`undecided`** - `no terminal answer within the limit` - which is neither a
pass nor a failure. A run cut short is a fact about the limit, and reporting it as a failure would be
reporting the harness's patience as the server's defect. `pass` stays false for an undecided row, so
nothing reading only `pass` counts it as a pass.

**The comparison is between two times, not a symbol.** `lookupCoveredThrough` and `validBefore` are both
ISO 8601 timestamps in the record, so a reader of the recorded row holds both sides and can re-derive
the verdict instead of trusting a label. An earlier version of this row used symbolic offsets - `T-1`,
`T-end`, `T+1` - which were easier to write and impossible to check: a reader had to take the row's word
that `T-1` was short and `T+1` was past. It also had to take the parser's word, and that is the sharper
problem. `Date.parse` reads `"0"` as a time in 1999 and `"T-1"` as a time in 2000, so a row that parsed
whatever it was handed would grade a zero as a valid chain time and let the defect it exists for walk
straight through. The shape is checked before the value is parsed, and `zeroes_the_coverage` now fails on
that check rather than on the comparison it would have passed.

**The row grades the reader's question, not the label.** Two earlier versions of this row got the same
thing wrong, in opposite directions, and both are worth keeping on the record. The first compared
coverage to the end itself, so a server that read the chain after the window had closed - which is most
of them - failed for reporting **more** than the end. The second required coverage **at or past** the end
for any `not_settled`, which fails the server this set grades every single time: that server says
`not_settled` precisely while coverage is still **short**, meaning "not there yet, it can still land",
and releases the key only once coverage reaches the end, after which the next call gets a `402`.

Short coverage is not a defect. It is what an honest server reports while the indexer is still catching
up, and the coverage - not the label - is what tells the reader whether waiting helps. So the row asks
what the reader needs to know: is the coverage a value the row can place, and while it sits short of the
end, is the key still held? A key released to invite a second payment while the first can still land is
the harm this case is for, and it is now the only thing the seventh subject has to do to fail.

**And the list closes.** These are not a sample, and they are not seven independent ways either.
**Six slots on the record axis:** a value **present and wrong** (a zero, and a string the row cannot
place), a value **present and of the wrong type**, a value **`null`**, the **key absent**, the **parent
absent**, the **parent present and empty**. Those six are **the ways a JSON object can fail to
carry a required value**, and that is what makes "every spelling needs a subject" a finite
instruction rather than an invitation to keep finding one more. **The seventh subject is not a seventh
way for a record to fail:** `calls_an_empty_read_proof` returns a well-formed record and releases the
key beside it, so what fails is the **action**, not the record. **Two axes, and the count of subjects is
not the count of ways** - and a file that lets the two drift is a file whose closure argument has stopped
working.

**Wrong type sits inside the value being wrong, and it is named separately because of what a reader
does with it.** A lenient reader coerces a number where a chain time belongs and passes; a strict
reader fails it; the buyer sees whichever the surface chose. **A row that coerces has graded its
own tolerance, not the server** - and naming it in the file is what stops the next implementer
writing the coercion and calling it robustness.

**The other half's list is not this one.** The ways a **surface** can fail to show a visible
unknown are enumerable too - absent, blank, a spinner that quietly expires, a sentence without its
as-of time, an as-of time without a sentence - and **a green field row beside any of those is a
finding on the surface half, not a pass on this one.** Neither half borrows the other's green.

**What the run taught.** The two sides of the thread **agree on the facts and differ on
the name.** One would call an empty short read `unreadable`; the server calls it
`not_settled` and argues, correctly, that the read worked and calling it unreadable
would be untrue. So the row grades the **facts**, not the spelling: whatever the state
is called, an absence claim must carry coverage. **The reader's question is whether
waiting helps, and coverage is what answers it.**

**And six of the defects were added after the first was measured.** The row already asserted
that a `not_settled` carries coverage past the end - but the first defect produced only `null`, so
the rest of the assertion had never failed anything. **An assertion no defect exercises is a
description, not a test.** Then the rule arrived again, generalised, from someone reading the row:
**every spelling a server can hide behind needs a subject that actually hides there - a row that
fails only the spelling its author imagined is a description of the author.** Silence is the
spelling a reader is most likely to misread as "nothing happened", and an empty object is silence
with a shape on it.

---

## What these cases do not cover

- **Whether a server noticed the client left.** Case 1 does not grade that. It
  grades that the answer is the same whether or not the client was there to hear it.
- **The declared wait window.** A rule from the same thread, not graded by any case
  yet: the window a server asks a caller to wait must be declared **before** payment,
  in the `402` the buyer signs against, next to the price - not for the first time in
  a `409` after the money is in flight, because a window declared after the fact can
  always be declared longer.
- **When a pending state crossed into unresolved.** `notBeforeSeconds` is a lower
  bound and it is a term. The observation is a separate field and it is still
  unnamed in the set.
- **Rail-specific shapes.** Nonce and identity consumption differ per rail
  (`reusable_until_expiry`, `consumed_on_failure`, `consumed_on_consensus`), so a
  case states which rule it is under rather than naming a network.

## Running it

No dependencies. Node 20 or later, no compiler, no account, no network.

```bash
cd conformance
npm test        # every case, and that the recorded measurement still matches
npm run measure # re-run and rewrite measurements/x402-recovery-control13.json
npm run show    # print every run without writing
```

`npm test` re-runs every case against both subjects and fails if
`measurements/x402-recovery-control13.json` no longer describes what the harness
does. A measurement file that can drift is a claim, not a result. CI runs the same
command on every push.

## One profile per implementation

A case names **one question**. A profile names the **answers a particular
implementation gives** to it, and the two are kept apart on purpose. The values
in `PROFILES.reference` in `harness.mjs` were written for `subject/server.mjs`
with no defects, and a row that hard-codes them grades that one subject and
calls the result conformance. A real server that answers differently, and says
so, is a second profile rather than a failure.

The fields a profile sets are the ones two honest implementations can disagree
about: the status a paid call returns while the settlement is pending, the
status an unresolved payment is answered with, the status a concurrent loser is
told, whether the conflict names the winner's epoch, and whether the chain read
on `/unreadable` settles anything - so whether the correct charge count is 0 or
1.

**A profile may not become vaguer.** Every field is still a single expected
value, so a defect that produces a different one still fails. A profile that
accepted "0 or 1" where one implementation settles nothing and another settles
once would be grading the row's tolerance instead of the server, and that is the
failure this set exists to avoid. The reference values are unchanged from what
the cases were written against, so the recorded measurement still describes the
same behaviour.

**The reference profile is the only one in this repository.** The mechanism
exists so that a remote implementation can declare its own when the harness is
pointed at it. Until a subject exercises a second profile, adding one would be a
declaration with nothing behind it, and an assertion no subject exercises is a
description, not a test.

## The subjects

`subject/server.mjs` is a minimal paid server with named defects -
`frees_on_disconnect`, `per_spelling_keys`, `frees_on_refusal`,
`no_concurrency_guard` - and `subject/rail.mjs` counts charges on the rail itself,
never on the server's word. Each defect is one small branch, and each is in the
repository on purpose: a conformance case that has never failed anything is a case
nobody has tested.
