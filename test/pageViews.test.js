const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

process.env.PAGE_VIEWS_FILE = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "page-views-")), "views.json");
process.env.ENABLE_WEB = "true";
process.env.ENABLE_DISCORD = "false";

const express = require("express");
const { cleanPage, cleanSource, countView, pageViewStats, save } = require("../src/pageViews");
const { registerPageViewRoutes } = require("../src/http/routes/pageViews");

test("pages and sources are cleaned or rejected", () => {
  assert.strictEqual(cleanPage("/Environment/misc/"), "/Environment/misc/");
  assert.strictEqual(cleanPage("/playground/?s=abc#x"), "/playground/");
  assert.strictEqual(cleanPage("/index.html"), "/");
  assert.strictEqual(cleanPage("/PrivacyPolicy"), "/PrivacyPolicy/");
  assert.strictEqual(cleanPage("https://evil.example/"), null);
  assert.strictEqual(cleanPage("/<script>/"), null);
  assert.strictEqual(cleanPage("/../etc/"), null);
  assert.strictEqual(cleanSource("www.Google.com"), "google.com");
  assert.strictEqual(cleanSource("rluwa.com"), "");
  assert.strictEqual(cleanSource("s.rluwa.com"), "");
  assert.strictEqual(cleanSource(""), "");
  assert.strictEqual(cleanSource("not a host"), null);
});

test("views add up per page and source, and survive a save", () => {
  countView("/", "discord.com");
  countView("/", "");
  countView("/playground/", "google.com");
  assert.ok(!countView("bad", "discord.com"));
  const stats = pageViewStats();
  assert.strictEqual(stats.today, 3);
  assert.deepStrictEqual(stats.topPages[0], ["/", 2]);
  assert.deepStrictEqual(Object.fromEntries(stats.topSources), { "discord.com": 1, "google.com": 1 });
  save();
  const saved = JSON.parse(fs.readFileSync(process.env.PAGE_VIEWS_FILE, "utf8"));
  assert.ok(JSON.stringify(saved).includes("discord.com"));
  assert.ok(!/\d+\.\d+\.\d+\.\d+/.test(JSON.stringify(saved)), "no addresses are stored");
});

test("POST /hit takes beacon text, skips bots and rate limits", async () => {
  const app = express();
  registerPageViewRoutes(app);
  const server = app.listen(0);
  const base = `http://127.0.0.1:${server.address().port}`;
  const hit = (body, ua = "Mozilla/5.0 Chrome/130") => fetch(`${base}/hit`, {
    method: "POST", headers: { "Content-Type": "text/plain;charset=UTF-8", "User-Agent": ua }, body,
  });
  try {
    const before = pageViewStats().today;
    assert.strictEqual((await hit(JSON.stringify({ page: "/faq/", source: "reddit.com" }))).status, 204);
    assert.strictEqual(pageViewStats().today, before + 1);
    await hit(JSON.stringify({ page: "/faq/" }), "Googlebot/2.1");
    await hit("not json");
    assert.strictEqual(pageViewStats().today, before + 1, "bots and junk aren't counted");
    for (let i = 0; i < 40; i++) await hit(JSON.stringify({ page: "/spam/" }));
    assert.ok(pageViewStats().today <= before + 1 + 30, "one caller is capped at 30 a minute");
  } finally {
    server.close();
  }
});
