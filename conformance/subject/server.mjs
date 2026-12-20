// A minimal paid x402-style server, in two modes.
//
//   mode: "correct"                the key is released by the payment's OUTCOME
//   mode: "frees_on_disconnect"    the key is released when the socket closes
//
// The second mode is the defect the case exists to catch. It passes every test
// where the client stays connected, which is why in-process suites never see it.
//
// The server is deliberately small. What is being graded is not its feature set
// but one question: does a lost connection change the payment's state?

import { createServer as createHttpServer } from "node:http";

const WINDOW_SECONDS = 30; // the wait this server declares BEFORE payment

export function createSubjectServer({ mode, rail, declaredWindowSeconds = WINDOW_SECONDS }) {
  /** intent -> { state, epoch, response, priorAttemptState, signatures } */
  const records = new Map();
  const control = {
    handlerRuns: 0,
    settleCalls: 0,
    /** set by the harness; the handler waits on it so the socket can be cut mid-run */
    hold: null,
    entered: null,
    release: null,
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

  const server = createHttpServer(async (req, res) => {
    const send = (status, body, headers = {}) => {
      if (res.writableEnded) return;
      res.writeHead(status, { "content-type": "application/json", ...headers });
      res.end(JSON.stringify(body));
    };

    if (req.method !== "POST" || req.url !== "/buy") {
      return send(404, { error: "not found" });
    }

    const payment = readPayment(req.headers["payment-signature"]);
    if (!payment) {
      return send(402, challenge());
    }

    const { intent, sig } = payment;
    const record = records.get(intent);

    // Terminal: already served. Replay, whatever signature arrives.
    if (record?.state === "delivered") {
      if (!record.signatures.includes(sig)) {
        record.signatures.push(sig);
        record.epoch += 1;
        record.priorAttemptState = "delivered";
      }
      return send(200, record.response, { "x-attempt-epoch": String(record.epoch) });
    }

    // In flight: this intent is being paid for right now. Not a new payment.
    if (record?.state === "in_flight") {
      return send(409, { error: "payment in flight" }, { "retry-after": String(declaredWindowSeconds) });
    }

    // New intent: take it, settle once, deliver.
    const fresh = { state: "in_flight", epoch: 1, response: null, priorAttemptState: null, signatures: [sig] };
    records.set(intent, fresh);

    if (mode === "frees_on_disconnect") {
      // THE DEFECT. The key is dropped when the client goes away, so a retry
      // arrives at a server that has forgotten the payment was ever taken.
      req.on("close", () => {
        if (fresh.state === "in_flight") records.delete(intent);
      });
    }

    if (control.entered) control.entered();
    const answer = await runHandler();

    if (control.release) await control.release;

    // Settle against the rail, once, keyed by the AUTHORIZATION (the signature).
    //
    // This is the part the first version of this harness got wrong. An
    // authorization is per-signature: a nonce belongs to a signature, not to an
    // intent. So replaying the same payment cannot double-charge on any honest
    // rail - the nonce is already spent. What double-charges is a FRESH
    // signature for the same intent, which is exactly what a client does after
    // losing a response, and exactly what a server that forgot the payment will
    // accept as a new one.
    control.settleCalls += 1;
    rail.settle(sig);

    fresh.state = "delivered";
    fresh.response = answer;
    return send(200, answer, { "x-attempt-epoch": "1" });
  });

  return {
    server,
    control,
    records,
    get url() {
      const address = server.address();
      return `http://127.0.0.1:${address.port}`;
    },
    listen() {
      return new Promise((resolve) => {
        server.listen(0, "127.0.0.1", () => resolve(this.url));
      });
    },
    close() {
      return new Promise((resolve) => {
        server.closeAllConnections?.();
        server.close(() => resolve());
      });
    },
  };
}
