// Web front end only: these paths are not on the worker socket.
const { ENABLE_WEB } = require("../../config");
const { limiterKey } = require("../../origin");
const { logBot } = require("../../log");
const { MAX_STATE_CHARS, TTL_MS, getShare, putShare, reuseShare, start, validState } = require("../../shareStore");
const { previewFor } = require("../../sharePreview");
const { record } = require("../../metrics");

const PER_MINUTE = 10;
const PER_DAY = 100;
const MINUTE_MS = 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

/** caller -> { minute: { count, resetAt }, day: { count, resetAt } } */
const rates = new Map();

function take(window, limit, length, now) {
  if (!window.resetAt || now > window.resetAt) {
    window.count = 0;
    window.resetAt = now + length;
  }
  if (window.count >= limit) return Math.ceil((window.resetAt - now) / 1000);
  return 0;
}

// Returns 0 when allowed (and counts it), else seconds until the caller may try again.
function allow(key) {
  const now = Date.now();
  let rate = rates.get(key);
  if (!rate) rates.set(key, (rate = { minute: {}, day: {} }));
  const wait = take(rate.minute, PER_MINUTE, MINUTE_MS, now) || take(rate.day, PER_DAY, DAY_MS, now);
  if (wait) return wait;
  rate.minute.count++;
  rate.day.count++;
  return 0;
}

setInterval(() => {
  const now = Date.now();
  for (const [key, rate] of rates) if (now > rate.day.resetAt) rates.delete(key);
}, 10 * MINUTE_MS).unref();

function registerShareRoutes(app) {
  if (!ENABLE_WEB) return;
  start();

  app.post("/share", (req, res) => {
    const state = req.body?.state;
    if (!validState(state)) {
      const tooLong = typeof state === "string" && state.length > MAX_STATE_CHARS;
      return res.status(tooLong ? 413 : 400).json({ error: tooLong ? "Code too large for a short link" : "Missing share state" });
    }
    // A reuse stores nothing, so it skips the rate limit.
    const reused = reuseShare(state);
    if (reused) record("share", "reused");
    if (reused) return res.json({ ...reused, ttlDays: Math.round(TTL_MS / DAY_MS) });
    const wait = allow(limiterKey(req));
    if (wait) {
      record("share", "refused by limit");
      return res.status(429).set("Retry-After", String(wait)).json({ error: "Too many short links. Try again later.", retryAfter: wait });
    }
    try {
      const { id, expiresAt, reused: wasReused } = putShare(state);
      record("share", wasReused ? "reused" : "made");
      res.json({ id, expiresAt, reused: wasReused, ttlDays: Math.round(TTL_MS / DAY_MS) });
      // Render now so the image is ready when Discord fetches it a moment later.
      previewFor(id, state).catch(err => logBot("Share Preview", `could not render ${id.slice(-6)}: ${err.message}`));
    } catch (err) {
      logBot("Share Store", `could not save a short link: ${err.message}`);
      res.status(503).json({ error: "Could not save the short link" });
    }
  });

  app.get("/share/:id", (req, res) => {
    res.setHeader("Cache-Control", "private, no-store");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("X-Content-Type-Options", "nosniff");
    const found = getShare(req.params.id);
    if (!found) return res.status(404).json({ error: "unknown" });
    if (found.expired) return res.status(410).json({ error: "expired" });
    res.json({ state: found.state, expiresAt: found.expiresAt });
  });
}

module.exports = { registerShareRoutes };
