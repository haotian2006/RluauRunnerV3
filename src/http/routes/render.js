const net = require("net");

const { ROBLOX_KEY, limiterKey } = require("../../origin");
const { record } = require("../../metrics");
const { RenderError } = require("../../render");
const { render } = require("../../renderClient");
const { matchesSecret } = require("../middleware");

const RATE_WINDOW_MS = 60 * 1000;
const PUBLIC_LIMIT = 30;
const RUN_LIMIT = 120;
const MAX_TRACKED = 20000;
const OVERFLOW = "overflow";
const FORMATS = new Set(["latex", "dot", "table"]);
const callers = new Map();
const runs = { start: 0, count: 0 };

setInterval(() => {
  const now = Date.now();
  for (const [k, v] of callers) if (now - v.start >= RATE_WINDOW_MS) callers.delete(k);
}, RATE_WINDOW_MS).unref();

function expandIpv6(ip) {
  if (!ip.includes("::")) return ip.split(":");
  const [head, tail] = ip.split("::");
  const a = head ? head.split(":") : [];
  const b = tail ? tail.split(":") : [];
  return [...a, ...Array(Math.max(0, 8 - a.length - b.length)).fill("0"), ...b];
}

function callerKey(req) {
  const key = limiterKey(req);
  if (key === ROBLOX_KEY) return key;
  const ip = String(key).replace(/^::ffff:/, "");
  if (net.isIPv4(ip)) return ip;
  if (net.isIPv6(ip)) return `${expandIpv6(ip).slice(0, 4).join(":")}::/64`;
  // A forged header: one shared bucket for all of those.
  return "invalid-address";
}

function count(entry, limit, now) {
  if (now - entry.start >= RATE_WINDOW_MS) {
    entry.start = now;
    entry.count = 0;
  }
  if (entry.count >= limit) return { ok: false, retryAfter: Math.ceil((entry.start + RATE_WINDOW_MS - now) / 1000) };
  entry.count += 1;
  return { ok: true };
}

function allowPublic(key, now = Date.now()) {
  let entry = callers.get(key);
  if (!entry) {
    if (callers.size >= MAX_TRACKED && key !== OVERFLOW) return allowPublic(OVERFLOW, now);
    entry = { start: now, count: 0 };
    callers.set(key, entry);
  }
  return count(entry, key === OVERFLOW ? PUBLIC_LIMIT * 10 : PUBLIC_LIMIT, now);
}

const QUERY_OPTIONS = ["size", "color", "background", "padding", "display", "type", "engine", "header"];

function queryOptions(query) {
  const options = {};
  for (const name of QUERY_OPTIONS) {
    if (typeof query[name] === "string") options[name] = query[name];
  }
  for (const name of ["color", "background"]) {
    if (typeof options[name] === "string" && /^[0-9a-f]{6}$/i.test(options[name])) options[name] = `#${options[name]}`;
  }
  return options;
}

function registerRenderRoutes(app) {
  async function handle(req, res, format, source, options, cacheable) {
    record("render", FORMATS.has(format) ? format : "invalid");
    const isRun = matchesSecret(req.headers["x-secret-token"]);
    let who;
    let verdict;
    if (isRun) {
      const runId = String(req.headers["x-render-run"] || "").replace(/[^\w-]/g, "").slice(0, 64) || "unknown";
      who = { caller: `run:${runId}`, isRun: true };
      verdict = count(runs, RUN_LIMIT, Date.now());
    } else {
      const key = callerKey(req);
      who = { caller: key, isRun: false, shared: key === ROBLOX_KEY || key === "invalid-address" };
      verdict = allowPublic(key);
    }
    if (!verdict.ok) {
      res.setHeader("Retry-After", String(verdict.retryAfter));
      return res.status(429).json({ error: `Rate limit: max ${isRun ? RUN_LIMIT : PUBLIC_LIMIT} renders per minute`, retryAfter: verdict.retryAfter });
    }
    const controller = new AbortController();
    res.on("close", () => {
      if (!res.writableFinished) controller.abort();
    });
    try {
      const image = await render(format, source, options, { ...who, signal: controller.signal });
      res.setHeader("Content-Type", image.contentType);
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.setHeader("Cache-Control", cacheable ? "public, max-age=86400" : "no-store");
      if (image.contentType === "image/svg+xml") res.setHeader("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'");
      res.send(image.body);
    } catch (err) {
      if (res.headersSent || controller.signal.aborted) return;
      const known = err instanceof RenderError || Number.isInteger(err?.status);
      const status = known ? err.status : 500;
      if (err?.retryAfter) res.setHeader("Retry-After", String(err.retryAfter));
      res.status(status).json({ error: known ? err.message : "render failed", ...(err?.retryAfter ? { retryAfter: err.retryAfter } : {}) });
    }
  }

  app.post("/render", (req, res) => {
    const body = req.body || {};
    return handle(req, res, body.format, body.source, body.options ?? {}, false);
  });

  app.get("/render/:format", (req, res) => {
    const format = req.params.format;
    const source = typeof req.query.src === "string" ? req.query.src : undefined;
    return handle(req, res, format, source, queryOptions(req.query), true);
  });
}

module.exports = { callerKey, registerRenderRoutes };
