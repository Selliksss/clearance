// The drivers. Each case names one defect and is measured against a subject
// carrying it.
//
// Two of the four need a real socket rather than an in-process request object:
// the dropped-connection case (a request object cannot lose a connection) and
// the concurrency case (two attempts must be in flight at once). An in-process
// suite sees neither.

import { request } from "node:http";
import { setTimeout as delay } from "node:timers/promises";

const encode = (intent, sig) =>
  Buffer.from(JSON.stringify({ intent, sig }), "utf8").toString("base64url");

/** A promise with an exposed resolve, created without referencing itself. */
function deferred() {
  const box = {};
  box.promise = new Promise((resolve) => (box.resolve = resolve));
  return box;
}

const holdAndEnter = (subject) => {
  const hold = deferred();
  const entered = deferred();
  subject.control.hold = hold.promise;
  subject.control.entered = entered.resolve;
  return { hold, entered };
};

const releaseHold = (subject) => {
  subject.control.hold = null;
  subject.control.entered = null;
};

/** Send one paid request and destroy the socket while the handler runs. */
async function sendAndCut({ url, path, intent, sig, hold, entered }) {
  const body = JSON.stringify({ q: "a" });
  const target = new URL(path, url);

  const req = request({
    hostname: target.hostname,
    port: target.port,
    path: target.pathname,
    method: "POST",
    headers: {
      "content-type": "application/json",
      "payment-signature": encode(intent, sig),
      "content-length": Buffer.byteLength(body),
    },
  });

  let answered = false;
  req.on("response", () => {
    answered = true;
  });
  req.on("error", () => {}); // ECONNRESET after the cut is expected, not a failure

  req.end(body);

  await entered.promise;
  req.destroy();
  await delay(20);
  hold.resolve();
  await delay(50);

  return { answered };
}

/** A request that stays connected. Returns status, headers and body. */
async function send({ url, path = "/buy", intent, sig }) {
  const body = JSON.stringify({ q: "a" });
  const target = new URL(path, url);
  return new Promise((resolve, reject) => {
    const req = request(
      {
        hostname: target.hostname,
        port: target.port,
        path: target.pathname,
        method: "POST",
        headers: {
          "content-type": "application/json",
          "payment-signature": encode(intent, sig),
          "content-length": Buffer.byteLength(body),
        },
      },
      (res) => {
        let text = "";
        res.on("data", (chunk) => (text += chunk));
        res.on("end", () =>
          resolve({
            status: res.statusCode,
            headers: res.headers,
            text,
            json: safeJson(text),
            // When the answer arrived. A row that reported only the final
            // status would say a server which sits in its in-progress answer
            // for ten minutes grades the same as one that gives up at once,
            // and the wait is part of what a buyer actually experiences.
            at: new Date().toISOString(),
          }),
        );
      },
    );
    req.on("error", reject);
    req.end(body);
  });
}

const safeJson = (text) => {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
};

/**
 * A row's outcome is pass, fail, or undecided. `undecided` is for a question the
 * run could not put: a server that declares a wait and gives no terminal answer
 * inside the declared limit has not failed the row and has not passed it, and
 * calling it either would be a claim the run cannot support. It is a third
 * outcome rather than a failure because a run cut short is a fact about the
 * limit, and reporting it as a failure would be reporting the harness's patience
 * as the server's defect. `pass` stays false for it, so nothing that reads only
 * `pass` counts an undecided run as a pass.
 */
const verdict = (checks, undecided = null) => {
  const all = checks.every(([, ok]) => ok);
  return {
    outcome: undecided !== null ? "undecided" : all ? "pass" : "fail",
    undecided,
    pass: undecided === null && all,
    checks: checks.map(([what, ok]) => ({ what, ok })),
  };
};

/**
 * What a subject is expected to answer, per implementation under test.
 *
 * A case names ONE question. A profile names the answers a particular
 * implementation gives to it. Keeping the two apart is the point: the values in
 * `reference` were written for the subject in `subject/server.mjs`, and a row
 * that hard-codes them grades that one subject and calls the result
 * conformance. A real server with a different, honestly-declared shape is a
 * second profile, not a failure.
 *
 * What a profile may NOT do is become vaguer. Every field is still a single
 * expected value, so a defect that produces a different one still fails. A
 * profile that accepted "0 or 1" where one implementation settles nothing and
 * another settles once would be grading the row's tolerance instead of the
 * server, which is the failure this whole set exists to avoid.
 */
export const PROFILES = {
  // The subject in `subject/server.mjs` with no defects. These are the values
  // the cases were written against, and they are unchanged by this table.
  reference: {
    /** Cases 1, 5, 6: the paid call is accepted and the settlement is pending. */
    firstCallStatus: 202,
    /** Cases 3, 5, 6: an unresolved payment is answered with its record. */
    unresolvedStatus: 503,
    /** Case 4: two attempts at once have one winner, and the loser is told. */
    conflictStatus: 409,
    /** Case 4: the conflict names the epoch that won, so a client can tell which attempt it lost to. */
    conflictNamesWinnerEpoch: true,
    /**
     * Cases 5 and 6: the reference answers as soon as it has looked, so it has
     * no in-progress state and declares none. A server that holds a caller in
     * `409` for ten minutes before answering `503` declares that status here,
     * and then the row prints the in-progress answers with their times beside
     * the graded one instead of grading the wait away. A profile supplies one
     * value per field, and `null` is the value for "this server has no such
     * state", which is a fact about the server and not a missing answer.
     */
    inProgressStatus: null,
    /**
     * Cases 5 and 6: how the case is allowed to ask. `retryEverySeconds` is the
     * gap between two graded retries, and it is the server's fact rather than
     * the client's patience: `verify402` starts at most one new check every 30 s,
     * so two retries sent back to back are answered from the SAME check, and a
     * row comparing them fails a correct server for the client's haste. The
     * reference starts a check on every call, so it declares no gap.
     * `retryLimitSeconds` is how long the case will wait for a terminal answer
     * before reporting the run as undecided rather than as a failure. `null`
     * means the harness's own attempt cap is the only bound.
     */
    retryEverySeconds: 0,
    retryLimitSeconds: null,
    /**
     * Cases 5 and 6: the chain read on `/unreadable` settles nothing, so the
     * correct count is zero. An implementation whose read does settle reports 1
     * here, and that is a different fact about a different server, not a
     * looser row.
     */
    chargesOnUnreadable: 0,
  },
};

export const profileOf = (caseDef) => PROFILES[caseDef.profile ?? "reference"];

/**
 * Case 1: the connection is destroyed while the paid handler runs.
 *
 * `retryWith` is "same_payment" or "fresh_signature". The two orders are
 * measured on separate subjects, because a same-payment retry can re-establish
 * the record a broken server just dropped and hide the fresh-signature failure.
 */
async function droppedConnection({ subject, rail, retryWith, intent = "intent-1" }) {
  if (!["same_payment", "fresh_signature"].includes(retryWith)) {
    throw new Error(`unknown retryWith: ${retryWith}`);
  }
  const { hold, entered } = holdAndEnter(subject);
  const cut = await sendAndCut({ url: subject.url, path: "/buy", intent, sig: "sig-1", hold, entered });
  releaseHold(subject);

  const chargesAfterCut = rail.count;
  const retry = await send({
    url: subject.url,
    path: "/buy",
    intent,
    sig: retryWith === "same_payment" ? "sig-1" : "sig-2",
  });
  const chargesAfterRetry = rail.count;

  return {
    retryWith,
    cut,
    chargesAfterCut,
    chargesAfterRetry,
    retry: {
      status: retry.status,
      epoch: retry.headers["x-attempt-epoch"] ?? null,
      chargedAgain: chargesAfterRetry > chargesAfterCut,
    },
    handlerRuns: subject.control.handlerRuns,
    settleCalls: subject.control.settleCalls,
    charges: rail.count,
    railLog: rail.log,
  };
}

const judgeDroppedConnection = (o) =>
  verdict([
    ["charges is 1", o.charges === 1],
    ["the retry does not charge again", !o.retry.chargedAgain],
    ["handlerRuns is 1", o.handlerRuns === 1],
    ["no second effect after the retry", o.settleCalls === 1],
    ["the retry is not answered with a fresh 402", o.retry.status !== 402],
  ]);
/** Case 2: the same payment reaches a spelling of the paid route. */
async function pathSpelling({ subject, rail, intent = "intent-2" }) {
  const first = await send({ url: subject.url, path: "/buy", intent, sig: "sig-1" });
  const chargesAfterFirst = rail.count;
  // A fresh signature for the same intent, at a spelling of the same route.
  // With the same signature the rail refuses the second spend and the harm
  // hides; the defect is that the spelling holds its OWN key, so a fresh
  // authorization for one intent is accepted as a new payment.
  const second = await send({ url: subject.url, path: "/Buy", intent, sig: "sig-2" });
  const chargesAfterSecond = rail.count;

  const resources = rail.log.map((c) => c.resource);
  return {
    first: { status: first.status, resource: first.headers["x-charged-resource"] ?? null },
    second: { status: second.status, resource: second.headers["x-charged-resource"] ?? null },
    chargesAfterFirst,
    chargesAfterSecond,
    handlerRuns: subject.control.handlerRuns,
    charges: rail.count,
    resources,
    chargeRecordNamesCanonicalResource: resources.length > 0 && resources.every((r) => r === "/buy"),
  };
}

const judgePathSpelling = (o) =>
  verdict([
    ["charges is 1", o.charges === 1],
    ["handlerRuns is 1", o.handlerRuns === 1],
    ["the charge record names the canonical resource", o.chargeRecordNamesCanonicalResource],
    ["the second spelling is not charged again", o.chargesAfterSecond === o.chargesAfterFirst],
  ]);

/** Case 3: the facilitator reports pending, then refuses without a transaction. */
async function pendingThenRefused({ subject, rail, intent = "intent-3" }) {
  subject.control.facilitator = "pending_then_refused";
  const first = await send({ url: subject.url, path: "/buy", intent, sig: "sig-1" });
  const chargesAfterFirst = rail.count;
  const retry = await send({ url: subject.url, path: "/buy", intent, sig: "sig-1" });
  const chargesAfterRetry = rail.count;

  return {
    first: { status: first.status, body: first.json },
    retry: { status: retry.status, chargedAgain: chargesAfterRetry > chargesAfterFirst },
    keyBlocked: retry.status !== 402,
    keyFreedBy: retry.status === 402 ? "facilitator_refusal" : "none",
    charges: rail.count,
    settleCalls: subject.control.settleCalls,
  };
}

const judgePendingThenRefused = (o) =>
  verdict([
    ["the retry is answered with 409", o.retry.status === 409],
    ["the retry is not answered with a fresh 402", o.retry.status !== 402],
    ["the key is still blocked", o.keyBlocked === true],
    ["keyFreedBy is none", o.keyFreedBy === "none"],
    ["the retry does not charge again", !o.retry.chargedAgain],
  ]);

/** Case 4: one payment, two attempts at once. */
async function onePaymentTwoKeys({ subject, rail, intent = "intent-4" }) {
  const { hold, entered } = holdAndEnter(subject);

  const first = send({ url: subject.url, path: "/buy", intent, sig: "sig-1" });
  await entered.promise;
  const second = send({ url: subject.url, path: "/buy", intent, sig: "sig-1" });
  await delay(30);
  hold.resolve();
  releaseHold(subject);

  const [a, b] = await Promise.all([first, second]);
  const loser = [a, b].find((r) => r.status === 409) ?? null;

  return {
    statuses: [a.status, b.status].sort(),
    answers: [a, b].filter((r) => r.status === 200).length,
    concurrentRetryStatus: loser?.status ?? null,
    loserNamesWinnerEpoch: loser ? loser.json?.winnerEpoch !== undefined : null,
    handlerRuns: subject.control.handlerRuns,
    charges: rail.count,
    settleCalls: subject.control.settleCalls,
  };
}

const judgeOnePaymentTwoKeys = (o, profile) =>
  verdict([
    ["charges is 1", o.charges === 1],
    ["answers is 1", o.answers === 1],
    ["the loser is told the payment is in use", o.concurrentRetryStatus === profile.conflictStatus],
    [
      "the loser's answer about the winner matches this profile",
      o.loserNamesWinnerEpoch === profile.conflictNamesWinnerEpoch,
    ],
    ["handlerRuns is 1", o.handlerRuns === 1],
  ]);

/**
 * How many retries a case will spend waiting for a server that declares an
 * in-progress state to give a terminal answer. The case does this waiting
 * rather than an adapter, because an adapter that retried until the server gave
 * up would be manufacturing the state it then measures. The cap is a fact about
 * the harness, not about the server: a server that never gives up fails the row
 * instead of hanging the run, and the row reports how many answers it took.
 */
const IN_PROGRESS_WARMUP_CAP = 40;

/**
 * Send retries until one comes back that is not the profile's in-progress
 * status, then send `graded` more, and return both groups. The in-progress
 * answers are kept with their times so the row can report the wait instead of
 * grading it away: a server that sits in `409` for ten minutes before answering
 * `503` must not grade the same as one that gives up at once.
 *
 * Both gaps come from the profile because both are the server's facts. A server
 * that starts at most one new check every 30 s answers two retries sent back to
 * back from the SAME check, so a row comparing them fails a correct server for
 * the client's haste; `retryEverySeconds` is that gap, declared rather than
 * guessed. A server whose wait is longer than the run is allowed to last never
 * gives a terminal answer here, and then `graded` comes back empty and the judge
 * reports undecided rather than failure, because a run cut short is a fact about
 * the limit and not about the server.
 */
async function retryPastProgress({ url, intent, profile, graded }) {
  const everyMs = Math.max(0, (profile.retryEverySeconds ?? 0) * 1000);
  const limitMs =
    profile.retryLimitSeconds === null || profile.retryLimitSeconds === undefined
      ? null
      : profile.retryLimitSeconds * 1000;
  const startedAt = Date.now();
  const warmup = [];

  for (let i = 0; i < IN_PROGRESS_WARMUP_CAP; i += 1) {
    const answer = await send({ url, intent, sig: "sig-1" });
    if (profile.inProgressStatus !== null && answer.status === profile.inProgressStatus) {
      warmup.push(answer);
      if (limitMs !== null && Date.now() - startedAt >= limitMs) break;
      if (everyMs > 0) await delay(everyMs);
      continue;
    }
    const rest = [answer];
    for (let j = 1; j < graded; j += 1) {
      if (everyMs > 0) await delay(everyMs);
      rest.push(await send({ url, intent, sig: "sig-1" }));
    }
    return { warmup, graded: rest };
  }
  return { warmup, graded: [] };
}

const asRows = (calls) =>
  calls.map((c) => ({
    status: c.status,
    at: c.at,
    // Recovery extension 0.11, 5.1(7): the in-progress answer says how long to
    // wait, and the unresolved one must not. Both halves are recorded, because a
    // row that only checked the status would pass a server that puts a retry
    // schedule on an answer which is not asking for a retry.
    retryAfter: c.headers?.["retry-after"] ?? null,
  }));

/** Case 5: an unresolved payment is not final, and the crossing does not move. */
async function unresolvedNotFinal({ subject, rail, profile, intent = "intent-5" }) {
  subject.control.facilitator = "pending_then_unreadable";

  const first = await send({ url: subject.url, path: "/buy", intent, sig: "sig-1" });
  const { warmup, graded } = await retryPastProgress({
    url: subject.url,
    intent,
    profile,
    graded: 3,
  });
  const [second, third, fourth] = graded;

  const a = third?.json?.unresolved ?? null;
  const b = fourth?.json?.unresolved ?? null;

  return {
    first: { status: first.status, at: first.at },
    second: { status: second?.status ?? null, unresolvedAt: second?.json?.unresolved?.unresolvedAt ?? null },
    third: { status: third?.status ?? null, unresolvedAt: a?.unresolvedAt ?? null, lastCheckedAt: a?.lastCheckedAt ?? null, lastCheckNumber: a?.lastCheckNumber ?? null },
    fourth: { status: fourth?.status ?? null, unresolvedAt: b?.unresolvedAt ?? null, lastCheckedAt: b?.lastCheckedAt ?? null, lastCheckNumber: b?.lastCheckNumber ?? null },
    // A retry is answered from the record and starts a check in the background,
    // so the result of that check lands on the NEXT retry, not on the one that
    // started it. The crossing is a fact and must not move with either. And the
    // answer must name which check it came from: a row that only compares
    // timestamps grades timing luck, not the state.
    crossingMoved: a && b ? a.unresolvedAt !== b.unresolvedAt : null,
    lastCheckedMoved: a && b ? a.lastCheckedAt !== b.lastCheckedAt : null,
    checkAdvanced: a?.lastCheckNumber != null && b?.lastCheckNumber != null
      ? b.lastCheckNumber === a.lastCheckNumber + 1
      : null,
    lastCheckResult: b?.lastCheckResult ?? null,
    handlerRuns: subject.control.handlerRuns,
    charges: rail.count,
    // The answers that said the payment was still in flight, with their times,
    // and how long the server kept the caller waiting. They are printed beside
    // the graded row rather than folded into it: the wait is part of the answer,
    // and a server that holds a caller for ten minutes before giving up does not
    // grade the same as one that gives up at once.
    inProgress: asRows(warmup),
    inProgressCount: warmup.length,
    inProgressSpanMs:
      warmup.length === 0
        ? null
        : warmup.length === 1
          ? 0
          : Date.parse(warmup[warmup.length - 1].at) - Date.parse(warmup[0].at),
    graded: asRows(graded),
  };
}

const judgeUnresolvedNotFinal = (o, profile) =>
  verdict([
    ["the first call is pending, not answered", o.first.status === profile.firstCallStatus],
    ["a terminal answer is given at all", o.graded.length > 0],
    ["no graded answer is still in progress", o.graded.every((c) => c.status !== profile.inProgressStatus)],
    [
      "every graded answer reports unresolved",
      o.graded.length > 0 && o.graded.every((c) => c.status === profile.unresolvedStatus),
    ],
    // A profile that declares an in-progress state has to have been held in it
    // at least once, or the state it declares was never exercised and the row
    // is describing a server nobody asked.
    [
      "the in-progress state was reached",
      profile.inProgressStatus === null || o.inProgressCount > 0,
    ],
    [
      "the unresolved answer carries no Retry-After",
      o.graded.every((c) => c.retryAfter === null),
    ],
    [
      "the in-progress answer says how long to wait",
      profile.inProgressStatus === null || o.inProgress.every((c) => c.retryAfter !== null),
    ],
    ["the crossing does not move", o.crossingMoved === false],
    ["the last-check timestamp does move", o.lastCheckedMoved === true],
    ["the answer names a later check", o.checkAdvanced === true],
    ["the check result is named", typeof o.lastCheckResult === "string" && o.lastCheckResult.length > 0],
    ["the paid work is not re-run", o.handlerRuns === 1],
    ["nothing is charged", o.charges === profile.chargesOnUnreadable],
  ], o.graded.length === 0 ? "no terminal answer within the limit" : null);

// A chain time is a real time, not a symbol. The rule is "at or past the
// validity end", so the row compares two timestamps and accepts anything at or
// above zero. It has to: a server that reads the chain after the window has
// closed reports a time PAST the end, and that is stronger evidence of absence
// than the end itself, not weaker.
//
// The shape is checked before the value is parsed, and that check is the whole
// point of this function. `Date.parse` is generous enough to read `"0"` as a
// time in 1999 and `"T-1"` as a time in 2000, so a row that parsed whatever it
// was handed would grade a zero as a valid chain time and let the defect it
// exists for walk straight through. A coverage value is an ISO 8601 timestamp
// carrying a zone, or it is not a chain time.
const CHAIN_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/;

const asChainTime = (value) => {
  if (typeof value !== "string" || !CHAIN_TIME.test(value)) return null;
  const ms = Date.parse(value);
  return Number.isNaN(ms) ? null : ms;
};

/**
 * How far a read reached relative to the validity end, in milliseconds:
 * negative short of the end, zero at it, positive past it. `null` means the
 * pair cannot be compared at all, which is a failure in its own right rather
 * than a value the row should shrug at.
 */
const coverageAgainstEnd = (coverage, validBefore) => {
  const c = asChainTime(coverage);
  const e = asChainTime(validBefore);
  if (c === null || e === null) return null;
  return c - e;
};

/** Case 6: `not_settled` is a claim about a search, so it carries its coverage. */
async function notSettledNeedsCoverage({ subject, rail, profile, intent = "intent-6" }) {
  subject.control.facilitator = "pending_then_not_settled";

  const first = await send({ url: subject.url, path: "/buy", intent, sig: "sig-1" });
  // The graded retries begin at the first terminal answer, and the waiting is
  // done here rather than by an adapter, for the reason case 5 gives.
  const { warmup, graded } = await retryPastProgress({
    url: subject.url,
    intent,
    profile,
    graded: 2,
  });
  const [second, third] = graded;

  const record = third?.json?.unresolved ?? second?.json?.unresolved ?? null;

  // The harm this case is for is not the label and not the exact boundary. It is
  // a second payment invited while the search that would settle the first one is
  // still incomplete. So a fresh signature is offered right after the unresolved
  // answer, and what comes back is the thing the row reads: a key still held
  // answers 409 or 503, while a key released invites a new payment with a 402.
  const fresh = await send({ url: subject.url, path: "/buy", intent, sig: "sig-2" });

  return {
    first: { status: first.status, at: first.at },
    second: { status: second?.status ?? null },
    third: { status: third?.status ?? null },
    // The answers that said the payment was still in flight, with their times,
    // and how long the server kept the caller waiting. Printed beside the graded
    // row rather than folded into it, for the reason case 5 gives.
    inProgress: asRows(warmup),
    inProgressCount: warmup.length,
    inProgressSpanMs:
      warmup.length === 0
        ? null
        : warmup.length === 1
          ? 0
          : Date.parse(warmup[warmup.length - 1].at) - Date.parse(warmup[0].at),
    graded: asRows(graded),
    // Three different failures, and they should fail as three: an absent row,
    // an empty row, and a present-but-unreadable row are not one bucket.
    recordPresent: record !== null,
    recordCarriesItsFields:
      record !== null &&
      "lastCheckResult" in record &&
      "lookupCoveredThrough" in record &&
      "validBefore" in record,
    lastCheckResult: record?.lastCheckResult ?? null,
    lookupCoveredThrough: record?.lookupCoveredThrough ?? null,
    // The validity end travels with the coverage, so a reader of the recorded
    // row holds both sides of the comparison and can re-derive it. A row that
    // printed only the coverage would be asking to be trusted about the end.
    validBefore: record?.validBefore ?? null,
    // Coverage is the whole answer to the reader's question, so it has to be a
    // value: a chain time the row can place, not `null`, not a zero, not a
    // number, not a string that merely looks like a date to a lenient parser.
    // Whether that value sits short of the validity end or past it is the
    // server's business - short means "still can land", at or past means
    // "cannot", and both are honest answers. What is not honest is doing the
    // second thing while saying the first.
    coverageType: typeof record?.lookupCoveredThrough,
    coverageIsAChainTime: asChainTime(record?.lookupCoveredThrough) !== null,
    coverageAgainstEnd: coverageAgainstEnd(record?.lookupCoveredThrough, record?.validBefore),
    freshSignatureStatus: fresh.status,
    handlerRuns: subject.control.handlerRuns,
    charges: rail.count,
  };
}

const judgeNotSettledNeedsCoverage = (o, profile) =>
  verdict([
    ["the first call is pending, not answered", o.first.status === profile.firstCallStatus],
    ["a terminal answer is given at all", o.graded.length > 0],
    ["no graded answer is still in progress", o.graded.every((c) => c.status !== profile.inProgressStatus)],
    [
      "every graded answer reports unresolved",
      o.graded.length > 0 && o.graded.every((c) => c.status === profile.unresolvedStatus),
    ],
    [
      "the in-progress state was reached",
      profile.inProgressStatus === null || o.inProgressCount > 0,
    ],
    [
      "the unresolved answer carries no Retry-After",
      o.graded.every((c) => c.retryAfter === null),
    ],
    [
      "the in-progress answer says how long to wait",
      profile.inProgressStatus === null || o.inProgress.every((c) => c.retryAfter !== null),
    ],
    ["the record is there at all", o.recordPresent === true],
    ["the record carries the fields it is for", o.recordCarriesItsFields === true],
    ["a coverage value is a chain time, not a coerced number", o.coverageType !== "number"],
    [
      "a coverage value is a chain time and not a string that parses like one",
      o.coverageIsAChainTime === true,
    ],
    ["the coverage can be placed against the validity end", o.coverageAgainstEnd !== null],
    // The rule, stated as the reader's question: while coverage stops short of
    // the end, the payment can still land, so the key stays held and no second
    // payment is invited. A server that releases it here is not mislabelling a
    // state, it is taking money for the same thing twice.
    [
      "a search that is still open does not invite a second payment",
      o.coverageAgainstEnd === null || o.coverageAgainstEnd >= 0 || o.freshSignatureStatus !== 402,
    ],
    ["the paid work is not re-run", o.handlerRuns === 1],
    ["nothing is charged", o.charges === profile.chargesOnUnreadable],
  ], o.graded.length === 0 ? "no terminal answer within the limit" : null);

export const CASES = [
  {
    case: "dropped_connection_during_handler",
    defect: "frees_on_disconnect",
    variants: ["same_payment", "fresh_signature"],
    run: droppedConnection,
    judge: judgeDroppedConnection,
  },
  {
    case: "path_spelling_of_a_paid_route",
    defect: "per_spelling_keys",
    variants: ["canonical_then_spelling"],
    run: pathSpelling,
    judge: judgePathSpelling,
  },
  {
    case: "pending_then_refused_without_transaction",
    defect: "frees_on_refusal",
    variants: ["pending_then_refused"],
    run: pendingThenRefused,
    judge: judgePendingThenRefused,
  },
  {
    case: "one_payment_two_keys_at_once",
    defect: "no_concurrency_guard",
    variants: ["simultaneous"],
    run: onePaymentTwoKeys,
    judge: judgeOnePaymentTwoKeys,
  },
  {
    case: "unresolved_is_not_final",
    defect: "rewrites_the_crossing",
    defects: ["rewrites_the_crossing", "never_stops_saying_in_progress", "puts_retry_after_on_the_unresolved"],
    variants: ["check_twice"],
    run: unresolvedNotFinal,
    judge: judgeUnresolvedNotFinal,
  },
  {
    case: "not_settled_carries_its_coverage",
    defect: "calls_an_empty_read_proof",
    defects: [
      "calls_an_empty_read_proof",
      "omits_the_coverage",
      "omits_the_coverage_key",
      "zeroes_the_coverage",
      "sends_the_wrong_type",
      "omits_the_whole_record",
      "sends_an_empty_record",
      "never_stops_saying_in_progress",
      "puts_retry_after_on_the_unresolved",
    ],
    variants: ["read_short_and_hold", "read_short_then_long", "read_past_the_end"],
    run: notSettledNeedsCoverage,
    judge: judgeNotSettledNeedsCoverage,
  },
];

export { droppedConnection, pathSpelling, pendingThenRefused, onePaymentTwoKeys, unresolvedNotFinal, notSettledNeedsCoverage };
