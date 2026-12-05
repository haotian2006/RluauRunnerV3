// Usage: journalctl -u luau-bot -o short-iso | node scripts/backfill-daily-activity.js <out.json> [--shares dates.txt]
// --shares holds one YYYY-MM-DD per link made. Days already in <out.json> are left alone.
const fs = require("fs");

const [out, flag, sharesFile] = process.argv.slice(2);
if (!out) throw new Error("usage: backfill-daily-activity.js <out.json> [--shares dates.txt]");

let days = {};
try {
  days = JSON.parse(fs.readFileSync(out, "utf8")).days || {};
} catch {}
const existing = new Set(Object.keys(days));
const add = (day, key) => {
  if (existing.has(day)) return;
  const entry = days[day] || (days[day] = {});
  entry[key] = (entry[key] || 0) + 1;
};

let text = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => { text += chunk; });
process.stdin.on("end", () => {
  for (const line of text.split("\n")) {
    const stamp = line.match(/^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}[+-]\d{2}:?\d{2})/);
    if (!stamp) continue;
    const day = new Date(stamp[1]).toISOString().slice(0, 10);
    if (/\binvoked (compile|compileWOption) with code length/.test(line)) add(day, "discord");
    else if (line.includes("[Web Run]")) add(day, "web");
  }
  if (flag === "--shares" && sharesFile) {
    for (const day of fs.readFileSync(sharesFile, "utf8").split("\n")) {
      if (/^\d{4}-\d{2}-\d{2}$/.test(day.trim())) add(day.trim(), "shares");
    }
  }
  fs.writeFileSync(out, JSON.stringify({ days }), { mode: 0o600 });
  const filled = Object.keys(days).filter((day) => !existing.has(day)).sort();
  console.log(`filled ${filled.length} days${filled.length ? ` (${filled[0]} to ${filled.at(-1)})` : ""}`);
});
