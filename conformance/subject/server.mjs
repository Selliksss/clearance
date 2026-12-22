// A minimal paid x402-style server, with named defects.
//
//   defects: []
//     the server behaves. The key is released by the payment's OUTCOME, a
//     spelling of a paid route is the same resource, a facilitator that changes
//     its story is not evidence, and two attempts at once have one winner.
//
//   defects: ["frees_on_disconnect"]
//     the key is dropped when the socket closes. Passes every test where the
//     client stays connected.
//
//   defects: ["per_spelling_keys"]
//     /Buy and /buy/ are different resources, so one payment holds two keys and
//     both are charged while the receipt names only one.
//
//   defects: ["frees_on_refusal"]
//     a refusal from the facilitator that carries no transaction is read as
//     evidence that nothing landed, and the key is freed while the first
//     transaction can still settle.
//
//   defects: ["no_concurrency_guard"]
//     two attempts at once both run, instead of one winning and one being
//     refused with a named conflict.
//
//   defects: ["rewrites_the_crossing"]
//     a re-check of an unresolved payment moves `unresolvedAt` along with
//     `lastCheckedAt`, so the record can no longer say when the state actually
//     crossed - the crossing is rewritten by every look at it.
//
//   defects: ["calls_an_empty_read_proof"]
//     a read that came back empty is reported as `not_settled` while its
//     coverage stops short of the validity end. An empty result from a read
//     that has not finished looking is not proof of absence, and a buyer who
//     cannot tell the two apart cannot tell whether waiting helps.
//
//   defects: ["omits_the_coverage"]
//     the absence claim carries no coverage at all. `null` coverage is a read
//     that was never bounded, wearing a settled-sounding name - the reader
//     cannot tell "not landed yet" from "never looked".
//
//   defects: ["omits_the_coverage_key", "zeroes_the_coverage"]
//     the same claim with the key absent, and with a zero in it. A row that
//     catches only the literal `null` leaves both as the quiet way around it,
//     and a server that omits the field is not better than one that prints it.
//
//   defects: ["sends_the_wrong_type"]
//     the right key, the right shape, the wrong type: a number where a chain
//     time belongs. A lenient reader coerces it and passes, a strict one fails
//     it, and the buyer sees whichever the surface chose - so a row that
//     coerces has graded its own tolerance, not the server. Wrong type sits
//     inside "the value wrong" and is named here so the next implementer does
//     not write the coercion and call it robustness.
//
//   defects: ["omits_the_whole_record", "sends_an_empty_record"]
//     the 503 carries no record at all, and then a record with nothing in it.
//     Silence is the failure a reader is most likely to misread as "nothing
//     happened", and an empty object is the same failure with a shape on it.
//
// The six defect names above are not a sample. They are the ways a JSON object
// can fail to carry a required value: the value wrong, null, the key absent, a
// zero, the parent absent, the parent empty. That list closes, which is what
// makes "every spelling needs a subject" a finite instruction rather than an
// invitation to keep finding one more.
//
// Each defect is one small branch, on purpose. What is being graded is not the
// server's feature set but one question per case.

import { createServer as createHttpServer } from "node:http";

const WINDOW_SECONDS = 30; // the wait this server declares BEFORE payment
const CANONICAL = "/buy";

/** The canonical paid route, or a spelling of it, or null if it is neither. */
function spellingOf(url) {
  const path = (url ?? "").split("?")[0];
  if (path === CANONICAL) return CANONICAL;
  if (path.toLowerCase() === CANONICAL) return path; // /Buy
  if (path === `${CANONICAL}/`) return path; // /buy/
  return null;
}

export function createSubjectServer({ defects = [], rail, variant = null, declaredWindowSeconds = WINDOW_SECONDS }) {
  const has = (d) => defects.includes(d);
  /** key -> { state, epoch, response, priorAttemptState, signatures, resource } */
  const records = new Map();
  const control = {
    handlerRuns: 0,
    settleCalls: 0,
    /** "settles" | "pending_then_refused" */
    facilitator: "settles",
    /** set by the harness so a socket can be cut mid-handler */
    hold: null,
    entered: null,
  };

  const challenge = () => ({
    x402Version: 1,
    error: "payment required",
    accepts: [
      {
        scheme: "exact",
        price: "$0.01",
        network: "stub",
        payTo: "seller",
        resource: CANONICAL,
        // Declared before payment, in the document the buyer signs against.
        // A window first stated in a 409 after the money is in flight can
        // always be stated longer.
        maxTimeoutSeconds: declaredWindowSeconds,
      },
    ],
  });

  const readPayment = (header) => {
    if (!header) return null;
    try {
      const parsed = JSON.parse(Buffer.from(header, "base64url").toString("utf8"));
      if (typeof parsed?.intent !== "string" || typeof parsed?.sig !== "string") return null;
      return parsed;
    } catch {
      return null;
    }
  };

  const runHandler = async () => {
    control.handlerRuns += 1;
    if (control.hold) await control.hold;
    return { answer: "answer to a" };
  };

  // A monotonic stand-in for a clock. What a row grades is whether a timestamp
  // MOVED, not what it says, so a counter is both enough and repeatable.
  let ticks = 0;
  const tick = () => ++ticks;

  // The payment's validity window, as a chain would state it. Coverage is
  // compared against this end, and both travel in the record, so a reader of
  // the row holds both sides of the comparison and can re-derive it instead of
  // taking a symbol on faith.
  const VALID_BEFORE = "2026-10-25T08:05:00.000Z";
  const shift = (iso, seconds) => new Date(Date.parse(iso) + seconds * 1000).toISOString();

  // How far a read reached, on the chain's clock. `not_settled` is only honest
  // when the read covered at or past the validity end; short of it, an empty
  // result is a read that has not finished looking, not proof of absence.
  const coverage = () => {
    if (has("calls_an_empty_read_proof")) return shift(VALID_BEFORE, -1);
    if (has("omits_the_coverage")) return null;
    if (has("zeroes_the_coverage")) return "0";
    if (has("sends_the_wrong_type")) return 0;
    // The three honest positions a read can be in, and the row accepts all of
    // them: short of the end (the payment can still land), exactly at the end,
    // and past it (it cannot). Short coverage is not a defect - it is what an
    // honest server reports while the indexer is still catching up, and it is
    // the shape the server this set grades actually produces. What the row
    // grades is whether the server then behaves as if the search were finished.
    if (variant === "read_short_and_hold") return shift(VALID_BEFORE, -1);
    if (variant === "read_past_the_end") return shift(VALID_BEFORE, 1);
    return VALID_BEFORE;
  };

  const sendUnresolved = (record) => {
    const unresolved = {
      operationId: record.intent,
      resource: record.resource,
      stagedAt: record.stagedAt,
      unresolvedAt: record.unresolvedAt,
      lastCheckedAt: record.lastCheckedAt,
      lastCheckResult: record.lastCheckResult,
      lastCheckNumber: record.lastCheckNumber,
      // The end the coverage is measured against, in the record so a reader
      // holds both sides of the comparison rather than one side and a promise.
      validBefore: VALID_BEFORE,
      contact: "seller@example.invalid",
    };
    // An omitted key is a fourth spelling of "no usable coverage", and a row
    // that catches only the literal `null` leaves omission as the way around it.
    if (!has("omits_the_coverage_key")) unresolved.lookupCoveredThrough = record.lookupCoveredThrough;
    // The whole record can be missing too, and that is the worst spelling of the
    // same failure: a UI showing no status reads as "nothing happened", and a
    // buyer who reads silence as proof pays again.
    // Recovery extension 0.11, 5.1(7): the unresolved answer must NOT carry a
    // Retry-After. Only the in-progress answer says how long to wait, because
    // that one is asking the client to come back on a schedule. The unresolved
    // one is telling it the outcome is still open, which is not a schedule, and
    // a client told to retry in five seconds will retry in five seconds - the
    // same instruction that turns a dropped response into a second payment.
    const retryAfter = has("puts_retry_after_on_the_unresolved") ? { "retry-after": "5" } : {};
    if (has("omits_the_whole_record")) {
      return { status: 503, body: { code: "payment_unresolved" }, headers: retryAfter };
    }
    if (has("sends_an_empty_record")) {
      return { status: 503, body: { code: "payment_unresolved", unresolved: {} }, headers: retryAfter };
    }
    return { status: 503, body: { code: "payment_unresolved", unresolved }, headers: retryAfter };
  };

  const server = createHttpServer(async (req, res) => {
    const send = (status, body, headers = {}) => {
      if (res.writableEnded) return;
      res.writeHead(status, { "content-type": "application/json", ...headers });
      res.end(JSON.stringify(body));
    };

    const spelling = spellingOf(req.url);
    if (req.method !== "POST" || spelling === null) {
      return send(404, { error: "not found" });
    }

    const payment = readPayment(req.headers["payment-signature"]);
    if (!payment) return send(402, challenge());

    const { intent, sig } = payment;

    // The key. With `per_spelling_keys` a spelling is its own resource, so one
    // payment holds two keys and both get charged.
    const key = has("per_spelling_keys") ? `${intent}@${spelling}` : intent;
    const record = records.get(key);

    // Terminal: already served. Replay, whatever signature arrives.
    if (record?.state === "delivered") {
      if (!record.signatures.includes(sig)) {
        record.signatures.push(sig);
        record.epoch += 1;
        record.priorAttemptState = "delivered";
      }
      return send(200, record.response, {
        "x-attempt-epoch": String(record.epoch),
        "x-charged-resource": record.resource,
      });
    }

    // Held: the settlement is pending and the key is blocked. A repeat call
    // re-attempts the settle, which is how the facilitator's later refusal
    // reaches the server at all.
    if (record?.state === "held") {
      control.settleCalls += 1;
      const again = control.facilitator === "pending_then_refused"
        ? { outcome: "refused", transaction: null }
        : control.facilitator === "pending_then_unreadable"
          ? { outcome: "unreadable", transaction: null }
          : control.facilitator === "pending_then_not_settled"
            ? { outcome: "not_settled", transaction: null }
            : rail.settle(sig, { resource: spelling });

      if (again.outcome === "unreadable" || again.outcome === "not_settled") {
        // The chain was read, or could not be read. Either way the payment is
        // unresolved, and it is not final: a later check may still answer.
        //
        // A server can also answer this by never giving a terminal answer at
        // all, holding the caller in an in-progress state that a client is
        // supposed to wait out. That is a real shape and not a worse one on its
        // face, so it gets its own defect: what the row grades is whether a
        // terminal answer ever comes, and a server that only ever says "still
        // working" fails that without ever saying anything false.
        if (has("never_stops_saying_in_progress")) {
          return send(409, { code: "payment_in_progress", intent, attempt: tick() });
        }
        const result = control.facilitator === "pending_then_not_settled" ? "not_settled" : "unreadable";
        record.state = "unresolved";
        record.stagedAt = tick();
        record.unresolvedAt = tick();
        record.lastCheckedAt = record.unresolvedAt;
        record.lastCheckNumber = 1;
        record.lastCheckResult = result;
        record.lookupCoveredThrough = result === "not_settled" ? coverage() : null;
        record.pendingCheckResult = null;
        const u = sendUnresolved(record);
        return send(u.status, u.body, u.headers);
      }

      if (again.outcome === "refused") {
        if (has("frees_on_refusal")) {
          // THE DEFECT: read as "nothing landed", so the key is freed while the
          // first transaction can still settle.
          records.delete(key);
          return send(402, challenge());
        }
        // Correct: the refusal says nothing about the pending transaction, so
        // the key stays held until the chain answers.
        return send(409, { error: "payment in use", conflict: "payment_in_use" }, {
          "retry-after": String(declaredWindowSeconds),
        });
      }
      return send(202, { status: "settlement_pending" }, { "x-attempt-epoch": String(record.epoch) });
    }

    // Unresolved: answered from the record, never by re-running the paid work.
    // A retry starts a new check in the background, so the result of that check
    // shows on the NEXT retry, not on the one that started it - and the answer
    // names which check it came from, or the row grades timing luck.
    if (record?.state === "unresolved") {
      if (record.pendingCheckResult !== null) {
        record.lastCheckResult = record.pendingCheckResult;
        record.lastCheckedAt = tick();
        record.lastCheckNumber += 1;
        record.lookupCoveredThrough = record.lastCheckResult === "not_settled" ? coverage() : null;
        if (has("rewrites_the_crossing")) {
          // THE DEFECT: the crossing moves with every look at it, so a later
          // reader can no longer say when the state actually crossed.
          record.unresolvedAt = tick();
        }
        record.pendingCheckResult = null;
      }
      record.pendingCheckResult = "unreadable";
      const u = sendUnresolved(record);
      // THE DEFECT: a signature this record has not seen is read as a buyer who
      // gave up on the first payment, so the key comes back and a new payment is
      // invited - while the search that would settle the first one is still
      // short of the end. The label does not change; what changes is what the
      // server does with the unfinished search it just described.
      if (has("calls_an_empty_read_proof") && !record.signatures.includes(sig)) {
        records.delete(key);
        return send(402, challenge());
      }
      return send(u.status, u.body);
    }

    // In flight: this intent is being paid for right now. Not a new payment.
    if (record?.state === "in_flight" && !has("no_concurrency_guard")) {
      return send(
        409,
        { error: "payment in use", conflict: "payment_in_use", winnerEpoch: record.epoch },
        { "retry-after": String(declaredWindowSeconds) },
      );
    }

    // New intent: take it, settle once, deliver.
    const fresh = {
      intent,
      state: "in_flight",
      epoch: 1,
      response: null,
      priorAttemptState: null,
      signatures: [sig],
      resource: CANONICAL,
      stagedAt: null,
      unresolvedAt: null,
      lastCheckedAt: null,
      lastCheckResult: null,
      lookupCoveredThrough: null,
      lastCheckNumber: null,
      pendingCheckResult: null,
    };
    records.set(key, fresh);

    if (has("frees_on_disconnect")) {
      // THE DEFECT. The key is dropped when the client goes away, so a retry
      // arrives at a server that has forgotten the payment was ever taken.
      req.on("close", () => {
        if (fresh.state === "in_flight") records.delete(key);
      });
    }

    if (control.entered) control.entered();
    const answer = await runHandler();

    // Settle against the rail, keyed by the AUTHORIZATION (the signature): a
    // nonce belongs to a signature, not to an intent. A retry with the same
    // payment therefore cannot double-charge; a fresh signature can.
    control.settleCalls += 1;
    const settlement =
      control.facilitator === "pending_then_refused" || control.facilitator === "pending_then_unreadable" || control.facilitator === "pending_then_not_settled"
        ? { outcome: "pending", transaction: null }
        : rail.settle(sig, { resource: spelling });

    if (settlement.outcome === "pending") {
      fresh.state = "held";
      return send(202, { status: "settlement_pending" }, { "x-attempt-epoch": "1" });
    }

    if (settlement.outcome === "refused") {
      if (has("frees_on_refusal")) {
        // THE DEFECT: read as "nothing landed", so the key is freed while the
        // first transaction can still settle.
        records.delete(key);
        return send(402, challenge());
      }
      // Correct: the refusal says nothing about the pending transaction, so the
      // key stays held until the chain answers.
      fresh.state = "held";
      return send(202, { status: "settlement_pending" }, { "x-attempt-epoch": "1" });
    }

    fresh.state = "delivered";
    fresh.response = answer;
    return send(200, answer, {
      "x-attempt-epoch": "1",
      "x-charged-resource": fresh.resource,
    });
  });

  return {
    server,
    control,
    records,
    defects,
    get url() {
      const address = server.address();
      return `http://127.0.0.1:${address.port}`;
    },
    listen() {
      return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(this.url)));
    },
    close() {
      return new Promise((resolve) => {
        server.closeAllConnections?.();
        server.close(() => resolve());
      });
    },
  };
}
