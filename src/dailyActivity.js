const fs = require("fs");
const path = require("path");

const { logBot } = require("./log");

const FILE = process.env.DAILY_ACTIVITY_FILE || path.join(
  process.env.STATE_DIRECTORY || path.join(__dirname, "..", "data"),
  "daily-activity.json",
);
const KEEP_DAYS = 90;
const SAVE_INTERVAL_MS = 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const KEYS = ["discord", "web", "shares"];

/** day ("YYYY-MM-DD", UTC) -> { discord, web, shares } */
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
  const cutoff = dayKey(Date.now() - KEEP_DAYS * DAY_MS);
  for (const day of Object.keys(days)) if (day < cutoff) delete days[day];
  try {
    fs.mkdirSync(path.dirname(FILE), { recursive: true });
    const temp = `${FILE}.tmp`;
    fs.writeFileSync(temp, JSON.stringify({ days }), { mode: 0o600 });
    fs.renameSync(temp, FILE);
  } catch (err) {
    dirty = true;
    logBot("Daily Activity", `could not save: ${err.message}`);
  }
}

function dayKey(at) {
  return new Date(at).toISOString().slice(0, 10);
}

function countActivity(key, at = Date.now()) {
  if (!KEYS.includes(key)) return;
  start();
  const day = days[dayKey(at)] || (days[dayKey(at)] = {});
  day[key] = (day[key] || 0) + 1;
  dirty = true;
}

// One { at, count } per UTC day, oldest first; `read` maps a day key to its count.
function dailySeries(read, count = 30, now = Date.now()) {
  const today = Date.parse(dayKey(now));
  const series = [];
  for (let i = count - 1; i >= 0; i--) {
    const at = today - i * DAY_MS;
    series.push({ at, count: read(dayKey(at)) || 0 });
  }
  return series;
}

function activitySeries(key, count = 30, now = Date.now()) {
  start();
  return dailySeries((day) => days[day]?.[key], count, now);
}

module.exports = { activitySeries, countActivity, dailySeries, dayKey, save, start };
