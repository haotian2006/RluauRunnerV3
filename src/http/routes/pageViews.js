// navigator.sendBeacon posts text, so the JSON body is parsed by hand.
const express = require("express");
const { ENABLE_WEB } = require("../../config");
const { limiterKey } = require("../../origin");
const { countView, start } = require("../../pageViews");

const PER_MINUTE = 30;
const MINUTE_MS = 60 * 1000;
const NOT_A_PERSON = /bot|crawl|spider|preview|headless|lighthouse|pingdom|uptime/i;

/** caller -> { count, resetAt } */
const rates = new Map();

setInterval(() => {
  const now = Date.now();
  for (const [key, rate] of rates) if (now > rate.resetAt) rates.delete(key);
}, MINUTE_MS).unref();

function allow(key) {
  const now = Date.now();
  let rate = rates.get(key);
  if (!rate || now > rate.resetAt) rates.set(key, (rate = { count: 0, resetAt: now + MINUTE_MS }));
  return ++rate.count <= PER_MINUTE;
}

function registerPageViewRoutes(app) {
  if (!ENABLE_WEB) return;
  start();
  app.post("/hit", express.text({ type: "*/*", limit: "1kb" }), (req, res) => {
    res.status(204);
    if (NOT_A_PERSON.test(req.get("user-agent") || "") || !allow(limiterKey(req))) return res.end();
    let body = req.body;
    if (typeof body === "string") {
      try { body = JSON.parse(body); } catch { body = null; }
    }
    if (body && typeof body === "object") countView(body.page, body.source);
    res.end();
  });
}

module.exports = { registerPageViewRoutes };
