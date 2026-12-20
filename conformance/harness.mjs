// The driver. A real socket, cut while the paid handler is still running.
//
// An in-process request object cannot drop a connection, which is exactly why
// this defect survives in-process suites. So the request goes over a real port,
// and the client destroys the socket at a moment it controls.
//
// The two retry orders are measured separately, on separate subjects. That is
// not tidiness: a same-payment retry can re-establish the record a broken server
// just dropped, so running it first hides the defect the fresh-signature retry
// would expose. Each order gets its own server and its own rail.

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

/** Send one paid request and destroy the socket while the handler runs. */
async function sendAndCut({ url, intent, sig, hold, entered }) {
  const body = JSON.stringify({ q: "a" });
  const target = new URL("/buy", url);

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

  // Wait until the paid handler has started, then cut the connection.
  await entered.promise;
  req.destroy();
  await delay(20);

  // Let the handler finish. A correct server still settles what it started.
  hold.resolve();
  await delay(50);

  return { answered };
}

/** A plain request that stays connected. Returns status, headers and body. */
async function send({ url, intent, sig }) {
  const body = JSON.stringify({ q: "a" });
  const target = new URL("/buy", url);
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
          resolve({ status: res.statusCode, headers: res.headers, text, json: safeJson(text) }),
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
 * The case: dropped connection during the handler, then one retry.
 *
 * `retryWith` is "same_payment" or "fresh_signature". The buyer pays, the
 * connection dies mid-handler, and the caller retries once, that way. Charges
 * are read from the rail, never from the server.
 */
export async function droppedConnection({ subject, rail, retryWith, intent = "intent-1" }) {
  if (!["same_payment", "fresh_signature"].includes(retryWith)) {
    throw new Error(`unknown retryWith: ${retryWith}`);
  }

  const hold = deferred();
  const entered = deferred();
  subject.control.hold = hold.promise;
  subject.control.entered = entered.resolve;

  const cut = await sendAndCut({ url: subject.url, intent, sig: "sig-1", hold, entered });
  subject.control.hold = null;
  subject.control.entered = null;

  const chargesAfterCut = rail.count;

  // The retry. Same signature, or a fresh one for the same intent.
  const retry = await send({
    url: subject.url,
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

/** The row this case asserts, evaluated against what was observed. */
export function judge(observed) {
  const checks = [
    ["charges is 1", observed.charges === 1],
    ["the retry does not charge again", !observed.retry.chargedAgain],
    ["handlerRuns is 1", observed.handlerRuns === 1],
    ["no second effect after the retry", observed.settleCalls === 1],
    ["the retry is not answered with a fresh 402", observed.retry.status !== 402],
  ];
  return {
    pass: checks.every(([, ok]) => ok),
    checks: checks.map(([what, ok]) => ({ what, ok })),
  };
}
