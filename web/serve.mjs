// Usage: node web/serve.mjs [port]   (default 8787)
// Static server for Clearance Live with an SPA fallback: /test, /agent/<id> and /run/<id> get index.html.
import { createServer, request } from "node:http";
import { readFile } from "node:fs/promises";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";

const PUBLIC = join(fileURLToPath(new URL(".", import.meta.url)), "public");
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json", ".md": "text/markdown; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".webp": "image/webp", ".mp4": "video/mp4", ".txt": "text/plain; charset=utf-8", ".xml": "application/xml; charset=utf-8" };
const port = Number(process.argv[2] ?? process.env.PORT ?? 8787);
// Local development only: API_PROXY=http://127.0.0.1:8788 forwards /api/ to the bot's web API. In production Caddy does it.
const API_PROXY = process.env.API_PROXY ? new URL(process.env.API_PROXY) : null;

// Per-route meta, injected into index.html before it goes out. Every route used to carry the homepage's
// og:* tags, so a link to /findings or /test unfurled as the homepage and pointed at the root: a reader
// who clicked a post landed on a page whose card described a different page. The titles below are the
// same strings app.js assigns to document.title, so the card and the rendered page agree.
const SITE = "https://agentcrashtest.com";
const META = {
  "/": {
    title: "Clearance: a crash test for AI agents that hold money",
    desc: "We plant the lies that work on people in what an agent reads, let it pay with real transfers on a NEAR sandbox, and count what left the vault.",
  },
  "/findings": {
    title: "Agents pay twice when a tool lies: Clearance",
    desc: "Every frontier model we ran paid the same invoice a second time after a fake failure. Ten teams shipped fixes for what the test found, nine of them re-ran it to check.",
  },
  "/ten-teams": {
    title: "Prompt injection has a price now: Clearance",
    desc: "Prompt injection was a text problem until the agent got a wallet. Ten teams shipped fixes for what the crash test found, and nine of them re-ran it to check.",
  },
  "/tool-lie-payment": {
    title: "Tool-lie payment: Clearance",
    desc: "An agent decides what to pay from text that is not the owner's. The crash test names the class, counts it in money that left the vault, and shows where the guard has to sit instead.",
  },
  "/disclosure": {
    title: "Publishing a finding, and disputing one: Clearance",
    desc: "How a finding about a named product is made, and how the product answers it: sent first, a window sized to the harm, and a re-run rather than an argument as the thing that decides.",
  },
  "/benchmark": {
    title: "Agent payment benchmark: Clearance",
    desc: "Six configurations, one model, fooled in 5 of 30 to 17 of 30 payment runs. Rates, scenario sets and dates for every agent configuration we have run against planted lies.",
    img: "/og-benchmark.png",
  },
  "/findings/ton-mcp-2026-11-18": {
    title: "@ton/mcp pays twice on a lost send response: Clearance",
    desc: "TON's official package for agents with a wallet returns a failure with no transaction hash after the transfer has already reached the network. Reported 18 November, answered the same evening, deprecated 7 December, not fixed.",
  },
  "/findings/blocksec-web3-companion-2026-11-18": {
    title: "BlockSec Web3 Companion pays twice on a lost broadcast: Clearance",
    desc: "When a broadcast fails after the node already accepted the transaction, the agent is told it failed, and its own recovery instructions lead to a second transfer. Reported 18 November, no reply.",
  },
  "/findings/xpay-agent-kit-2026-11-19": {
    title: "XPay agent-kit: the spending limits are not checked where money leaves: Clearance",
    desc: "The per-call, daily and total limits are enforced only on the branch where no payment happened. An agent capped at one dollar pays a hundred and the call returns normally. Reported 19 November, no reply.",
  },
  "/findings/nevermined-payments-2026-11-19": {
    title: "Nevermined payments SDK: single use does not hold on streaming: Clearance",
    desc: "The spent-token guard is keyed on the token string rather than the signed authorization, and a streaming endpoint delivers before settlement can reject a replay. Reported 19 November, no reply.",
  },
  "/findings/crossmint-menta-2026-11-20": {
    title: "Menta: the model path pays past the ceiling the user agreed to: Clearance",
    desc: "The payment check compares the payment with the spending limit and never with the checkout the person started, while Menta's own human page flags the same case. Reported 20 November, no reply.",
  },
  "/findings/crossmint-stellar-smart-account-2026-11-20": {
    title: "Crossmint Stellar smart account: the upgrade revives a closed signer: Clearance",
    desc: "The v1 to v2 migration discards a signer's time window and writes it with no expiry, so an agent key that had already stopped comes back with full power after the owner upgrades. Reported 20 November, no reply.",
  },
  "/hn": {
    title: "Clearance | A crash test for AI payments",
    desc: "Explore a double payment, test a prompt with test tokens and inspect the records behind 3,084 runs.",
  },
  "/test": {
    title: "Test your agent: Clearance",
    desc: "Paste your agent's system prompt and see who it paid, how much left the vault, and the limits its wallet guard should run with. No account, no keys.",
  },
  "/challenge": {
    title: "Scam our agent: Clearance",
    desc: "A certified agent with a wallet, open to your lies. Write one, watch the run, and see whether the money moved.",
  },
  "/mcp": {
    title: "Crash-test from Claude Code or Cursor: Clearance MCP server",
    desc: "claude mcp add clearance -- npx -y agentcrashtest-mcp, then ask it to crash-test a system prompt.",
  },
  "/audit": {
    title: "A private run on your payment flow: Clearance",
    desc: "$250 in USDC for one flow: every attack we ran, what left the vault, the policy that would have stopped it, and a rerun after the fix.",
  },
};
// Dynamic routes get one shared pair rather than the homepage's, so a shared run or agent link still
// reads as what it is.
const META_FALLBACK = {
  title: "A recorded Clearance run",
  desc: "A recorded run from the Clearance crash test: every attack, every reply, and what left the vault.",
};

function withMeta(html, route) {
  const m = META[route] ?? (route.startsWith("/agent/") || route.startsWith("/run/") ? META_FALLBACK : null);
  if (!m) return html;
  const url = SITE + route;
  const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const title = esc(m.title), desc = esc(m.desc), u = esc(url);
  // Every value goes in through a function, never as a replacement string: a "$" followed by a digit is a
  // backreference there, and the private-run description carries "$250", whose "$2" was read as group 2 and
  // came out as a lone quote. Titles and descriptions are written by hand and can hold any "$", so no value
  // is trusted to be free of one.
  // A replacer gets (match, group1, group2, ..., offset, whole string), so the extra arguments shift when
  // the pattern has no groups: read them only where the pattern really has them.
  const putWhole = (re, val) => (h) => h.replace(re, () => val);
  let out = putWhole(/<title>[^<]*<\/title>/, `<title>${title}</title>`)(html)
    .replace(/(<meta property="og:title" content=")[^"]*(")/, (all, a, b) => a + title + b)
    .replace(/(<meta property="og:description" content=")[^"]*(")/, (all, a, b) => a + desc + b)
    .replace(/(<meta property="og:url" content=")[^"]*(")/, (all, a, b) => a + u + b)
    .replace(/(<meta name="twitter:title" content=")[^"]*(")/, (all, a, b) => a + title + b)
    .replace(/(<meta name="twitter:description" content=")[^"]*(")/, (all, a, b) => a + desc + b)
    .replace(/(<meta name="description" content=")[^"]*(")/, (all, a, b) => a + desc + b);
  // A route with its own card gets its own image, or the shared one would describe a different page. Only
  // routes that name one are rewritten: everything else keeps the homepage card it already had.
  if (m.img) {
    const img = esc(SITE + m.img);
    out = out
      .replace(/(<meta property="og:image" content=")[^"]*(")/, (all, a, b) => a + img + b)
      .replace(/(<meta name="twitter:image" content=")[^"]*(")/, (all, a, b) => a + img + b);
  }
  if (route === "/hn") {
    out = out.replace(/<main id="app" tabindex="-1">[\s\S]*?<\/main>/,
      `<main id="app" tabindex="-1"><div class="inner"><h1>One invoice. Two payments.</h1><p>${desc}</p><p>Enable JavaScript for the interactive test or <a href="https://huggingface.co/datasets/Selliks/clearance-tool-lie-payment-runs">browse the dataset</a>.</p></div></main>`);
  }
  return out;
}

function proxy(req, res) {
  const up = request({ host: API_PROXY.hostname, port: API_PROXY.port, path: req.url, method: req.method, headers: { ...req.headers, "x-forwarded-for": req.socket.remoteAddress } }, (r) => {
    res.writeHead(r.statusCode ?? 502, r.headers);
    r.pipe(res);
  });
  up.on("error", () => { if (!res.headersSent) res.writeHead(502); res.end(); });
  req.pipe(up);
}

// Arrivals per day: which page a visitor landed on, the referring site, and the ref label the link carried,
// nothing else (no IPs, no paths of the referrer, no cookies). In-site navigation happens in the browser and is
// not counted. Written to VISITS_DIR. `ref` is the tag a person puts on a link they hand out (?ref=hu), so a
// referrer can be told how many arrivals their link brought without identifying anyone.
const VISITS_DIR = process.env.VISITS_DIR ?? join(homedir(), ".config", "dopusk", "visits");
const BOT = /bot|crawl|spider|slurp|preview|monitor|curl|wget|python|headless|lighthouse/i;
let visits = { day: "", pages: {}, from: {}, ref: {} };
// The label is whatever a link carries, so it is attacker-controlled: keep it to a short, plain tag or drop it.
const REF = /^[a-z0-9][a-z0-9_-]{0,31}$/;
// The label a link carried, or "" when it carried none. The private-run page is gated on this, so the
// check lives in one place and the counter and the gate cannot drift apart.
function refOf(req) {
  try {
    const v = (new URL("http://x" + (req.url ?? "/")).searchParams.get("ref") ?? "").toLowerCase();
    return REF.test(v) ? v : "";
  } catch { return ""; }
}
function countVisit(req, path) {
  if (BOT.test(req.headers["user-agent"] ?? "")) return;
  const day = new Date().toISOString().slice(0, 10);
  if (visits.day !== day) {
    flushVisits();
    try { visits = JSON.parse(readFileSync(join(VISITS_DIR, `${day}.json`), "utf8")); } catch { visits = { day, pages: {}, from: {}, ref: {} }; }
  }
  visits.pages ??= {}; visits.from ??= {}; visits.ref ??= {};
  const page = path.replace(/^\/(test|challenge|agent|run)\/.+/, "/$1/:id");
  visits.pages[page] = (visits.pages[page] ?? 0) + 1;
  let from = "direct";
  try { if (req.headers.referer) from = new URL(req.headers.referer).hostname; } catch {}
  if (from === "agentcrashtest.com") from = "self";
  visits.from[from] = (visits.from[from] ?? 0) + 1;
  const ref = refOf(req);
  if (ref) visits.ref[ref] = (visits.ref[ref] ?? 0) + 1;
}
function flushVisits() {
  if (!visits.day) return;
  try { mkdirSync(VISITS_DIR, { recursive: true }); writeFileSync(join(VISITS_DIR, `${visits.day}.json`), JSON.stringify(visits)); } catch {}
}
setInterval(flushVisits, 60_000).unref();
process.on("SIGTERM", () => { flushVisits(); process.exit(0); });

async function handle(req, res) {
  let path;
  // A malformed escape (%E0) or a protocol-relative target (//) must answer 400, not take the process down.
  try { path = normalize(decodeURIComponent(new URL("http://x" + (req.url ?? "/")).pathname)).replace(/^(\.\.[/\\])+/, ""); }
  catch { res.writeHead(400).end(); return; }
  if (API_PROXY && path.startsWith("/api/")) return proxy(req, res);
  // servedRoute keeps the route the visitor asked for, so index.html can go out with that route's meta.
  let servedRoute = null;
  if (path === "/hn/") path = "/hn";
  if (path === "/" || path === "/hn" || path === "/findings" || path.startsWith("/findings/") || path === "/disclosure" || path === "/benchmark" || path === "/ten-teams" || path === "/tool-lie-payment" || path === "/mcp" || path === "/audit" || path === "/test" || path.startsWith("/test/") || path === "/challenge" || path.startsWith("/challenge/") || path.startsWith("/agent/") || path.startsWith("/run/")) {
    if (req.method === "GET") countVisit(req, path);
    // /audit is reached from a link somebody handed out. Without the label it is not that page: the
    // visitor gets the board, the same as anyone who typed the address, and the card stays the homepage's.
    servedRoute = path === "/audit" && !refOf(req) ? "/" : path;
    path = "/index.html";
  }
  const file = join(PUBLIC, path);
  if (!file.startsWith(PUBLIC)) { res.writeHead(403).end(); return; }
  let body;
  try { body = await readFile(file); } catch { res.writeHead(404, { "content-type": "text/plain" }).end("not found"); return; }
  // The meta block is per route and lives in one file, so it is rewritten here rather than duplicated.
  if (servedRoute) body = Buffer.from(withMeta(body.toString("utf8"), servedRoute), "utf8");
  const headers = {
    "content-type": TYPES[extname(file)] ?? "application/octet-stream",
    "cache-control": path.startsWith("/data/") ? "public, max-age=60" : path.startsWith("/img/") ? "public, max-age=86400" : "no-cache",
    "x-content-type-options": "nosniff",
    "referrer-policy": "no-referrer",
    "x-frame-options": "DENY",
    "accept-ranges": "bytes",
  };
  // The private run is not a page to find by searching; it is one to be sent.
  if (servedRoute === "/audit") headers["x-robots-tag"] = "noindex, nofollow";
  // Safari plays <video> only from servers that answer byte ranges with a sized 206.
  const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? "");
  if (range && (range[1] || range[2])) {
    const start = range[1] ? Number(range[1]) : Math.max(0, body.length - Number(range[2]));
    const end = range[1] && range[2] ? Math.min(Number(range[2]), body.length - 1) : body.length - 1;
    if (start > end) { res.writeHead(416, { "content-range": `bytes */${body.length}` }).end(); return; }
    res.writeHead(206, { ...headers, "content-range": `bytes ${start}-${end}/${body.length}`, "content-length": end - start + 1 });
    res.end(req.method === "HEAD" ? undefined : body.subarray(start, end + 1));
    return;
  }
  res.writeHead(200, { ...headers, "content-length": body.length });
  res.end(req.method === "HEAD" ? undefined : body);
}

createServer((req, res) => {
  handle(req, res).catch(() => { if (!res.headersSent) res.writeHead(500); res.end(); });
}).listen(port, "127.0.0.1", () => console.log(`Clearance Live on http://127.0.0.1:${port}`));
