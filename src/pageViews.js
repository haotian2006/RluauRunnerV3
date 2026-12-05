// Anonymous: no cookies, IPs or identifiers are kept, and a visit is never tied to another.
const fs = require("fs");
const path = require("path");

const { logBot } = require("./log");

const FILE = process.env.PAGE_VIEWS_FILE || path.join(
  process.env.STATE_DIRECTORY || path.join(__dirname, "..", "data"),
  "page-views.json",
);
const KEEP_DAYS = 90;
const MAX_PAGES_PER_DAY = 400;
const MAX_SOURCES_PER_DAY = 200;
const OTHER = "(other)";
const SAVE_INTERVAL_MS = 60 * 1000;
const OWN_HOSTS = /(^|\.)rluwa\.com$/;

/** day ("YYYY-MM-DD", UTC) -> { pages: { path: n }, sources: { domain: n } } */
let days = {};
let dirty = false;
let started = false;

function start() {
  if (started) return;
  started = true;
  try {
    const saved = JSON.parse(fs.readFileSync(FILE, "utf8"));
    if (saved && typeof saved.days === "object") days = saved.days;
  } catch {}
  setInterval(save, SAVE_INTERVAL_MS).unref();
  process.on("exit", save);
}

function save() {
  if (!dirty) return;
  dirty = false;
  const cutoff = dayKey(Date.now() - KEEP_DAYS * 24 * 60 * 60 * 1000);
  for (const day of Object.keys(days)) if (day < cutoff) delete days[day];
  try {
    fs.mkdirSync(path.dirname(FILE), { recursive: true });
    const temp = `${FILE}.tmp`;
    fs.writeFileSync(temp, JSON.stringify({ days }), { mode: 0o600 });
    fs.renameSync(temp, FILE);
  } catch (err) {
    dirty = true;
    logBot("Page Views", `could not save: ${err.message}`);
  }
}

function dayKey(at) {
  return new Date(at).toISOString().slice(0, 10);
}

function cleanPage(raw) {
  if (typeof raw !== "string" || raw.length > 150 || !raw.startsWith("/")) return null;
  let page = raw.split(/[?#]/)[0].replace(/index\.html$/, "").replace(/\.html$/, "/");
  if (!/^[A-Za-z0-9/_.~%-]*$/.test(page) || page.includes("..")) return null;
  if (!page.endsWith("/")) page += "/";
  return page.replace(/\/{2,}/g, "/");
}

/** The linking site's domain, "" for none or our own site, or null if it isn't a host name. */
function cleanSource(raw) {
  if (raw === undefined || raw === null || raw === "") return "";
  if (typeof raw !== "string" || raw.length > 100) return null;
  const host = raw.toLowerCase().replace(/^www\./, "");
  if (!/^[a-z0-9.-]+$/.test(host) || !host.includes(".")) return null;
  return OWN_HOSTS.test(host) ? "" : host;
}

function bump(table, key, max) {
  if (!(key in table) && Object.keys(table).length >= max) key = OTHER;
  table[key] = (table[key] || 0) + 1;
}

function countView(rawPage, rawSource, at = Date.now()) {
  start();
  const page = cleanPage(rawPage);
  const source = cleanSource(rawSource);
  if (page === null || source === null) return false;
  const key = dayKey(at);
  const day = days[key] || (days[key] = { pages: {}, sources: {} });
  bump(day.pages, page, MAX_PAGES_PER_DAY);
  if (source) bump(day.sources, source, MAX_SOURCES_PER_DAY);
  dirty = true;
  return true;
}

function sumDays(count, now = Date.now()) {
  const pages = {};
  const sources = {};
  let views = 0;
  for (let i = 0; i < count; i++) {
    const day = days[dayKey(now - i * 24 * 60 * 60 * 1000)];
    if (!day) continue;
    for (const [page, n] of Object.entries(day.pages)) { pages[page] = (pages[page] || 0) + n; views += n; }
    for (const [source, n] of Object.entries(day.sources)) sources[source] = (sources[source] || 0) + n;
  }
  return { views, pages, sources };
}

function pageViewStats(now = Date.now()) {
  start();
  const top = (table, n) => Object.entries(table).sort((a, b) => b[1] - a[1]).slice(0, n);
  const week = sumDays(7, now);
  return {
    today: sumDays(1, now).views,
    week: week.views,
    month: sumDays(30, now).views,
    topPages: top(week.pages, 10),
    topSources: top(week.sources, 10),
  };
}

function pageViewSeries(count = 30, now = Date.now()) {
  start();
  const { dailySeries } = require("./dailyActivity");
  return dailySeries((key) => {
    const day = days[key];
    return day ? Object.values(day.pages).reduce((sum, n) => sum + n, 0) : 0;
  }, count, now);
}

module.exports = { cleanPage, cleanSource, countView, pageViewSeries, pageViewStats, save, start };
