const crypto = require("crypto");
const path = require("path");
const { fork } = require("child_process");
const os = require("os");

const MAX_SOURCE = { latex: 4000, dot: 20000, table: 20000 };
const ENGINES = ["dot", "neato", "fdp", "sfdp", "circo", "twopi", "osage", "patchwork"];
const RENDER_TIMEOUT_MS = 3000;
const START_TIMEOUT_MS = 15000;
const QUEUE_TIMEOUT_MS = 10000;
const MAX_WAITING = 16;
const RESERVED_FOR_RUNS = 4;
const MAX_WAITING_PER_CALLER = 2;
const RECYCLE_AFTER_JOBS = 500;
const CACHE_MAX_BYTES = 32 * 1024 * 1024;
const CACHE_MAX_ENTRIES = 500;
const CACHE_MAX_ENTRY_BYTES = 2 * 1024 * 1024;
const RUN_CALLER = "run";

class RenderError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const HEX = /^#[0-9a-f]{6}$/i;

function number(value, name, min, max, fallback) {
  if (value === undefined || value === null || value === "") return fallback;
  const n = Number(value);
  if (!Number.isFinite(n) || n < min || n > max) {
    throw new RenderError(400, `${name} must be a number from ${min} to ${max}`);
  }
  return n;
}

function colour(value, name, fallback, allowTransparent) {
  if (value === undefined || value === null || value === "") return fallback;
  const text = String(value).trim();
  if (allowTransparent && text.toLowerCase() === "transparent") return "transparent";
  if (!HEX.test(text)) {
    throw new RenderError(400, `${name} must be a #rrggbb colour${allowTransparent ? ' or "transparent"' : ""}`);
  }
  return text.toLowerCase();
}

function flag(value, name, fallback) {
  if (value === undefined || value === null || value === "") return fallback;
  if (value === true || value === "true" || value === "1") return true;
  if (value === false || value === "false" || value === "0") return false;
  throw new RenderError(400, `${name} must be true or false`);
}

const MAX_ROWS = 100;
const MAX_COLUMNS = 20;
const MAX_CELL = 300;
const MAX_TABLE_TEXT = 10000;

function splitTop(text, separator, braces) {
  const parts = [];
  let depth = 0;
  let start = 0;
  const rowBreak = separator === "\\\\";
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === "\\") {
      if (rowBreak && text[i + 1] === "\\" && depth === 0) {
        parts.push(text.slice(start, i));
        start = i + 2;
      }
      i += 1;
      continue;
    }
    if (braces && c === "{") depth++;
    else if (braces && c === "}") depth = Math.max(0, depth - 1);
    else if (!rowBreak && depth === 0 && text.startsWith(separator, i)) {
      parts.push(text.slice(start, i));
      start = i + separator.length;
      i += separator.length - 1;
    }
  }
  parts.push(text.slice(start));
  return parts;
}

function readGroup(text, open) {
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    if (text[i] === "\\") {
      i += 1;
    } else if (text[i] === "{") {
      depth++;
    } else if (text[i] === "}" && --depth === 0) {
      return { inner: text.slice(open + 1, i), end: i + 1 };
    }
  }
  return null;
}

// MathJax has no tabular, so it becomes an array of \text cells.
function tabularToArray(source) {
  const BEGIN = "\\begin{tabular}";
  const END = "\\end{tabular}";
  let out = "";
  let pos = 0;
  for (;;) {
    const at = source.indexOf(BEGIN, pos);
    if (at < 0) break;
    let specStart = at + BEGIN.length;
    while (/\s/.test(source[specStart] || "")) specStart++;
    if (source[specStart] === "[") {
      const close = source.indexOf("]", specStart);
      if (close < 0) break;
      specStart = close + 1;
      while (/\s/.test(source[specStart] || "")) specStart++;
    }
    const spec = source[specStart] === "{" ? readGroup(source, specStart) : null;
    const end = spec ? source.indexOf(END, spec.end) : -1;
    if (!spec || end < 0) break;
    const columns = spec.inner.replace(/[pmb]\{[^{}]*\}/g, "l").replace(/[@!]\{[^{}]*\}/g, "");
    const rows = splitTop(source.slice(spec.end, end), "\\\\", true).map((row) => {
      row = row.replace(/^\s*\[[^\]]*\]/, "");
      const lead = row.match(/^\s*((?:\\hline\s*)*)/)[1];
      const cells = splitTop(row.slice(lead.length), "&", true).map((cell) => {
        const text = cell.trim();
        // Inside \text{...}, an unmatched brace would end the cell early.
        let depth = 0;
        for (let i = 0; i < text.length; i++) {
          if (text[i] === "\\") i++;
          else if (text[i] === "{") depth++;
          else if (text[i] === "}" && --depth < 0) break;
        }
        if (depth !== 0) throw new RenderError(400, "a tabular cell has unbalanced braces");
        return !text || text.startsWith("\\multicolumn") ? text : `\\text{${text}}`;
      });
      return lead + cells.join(" & ");
    });
    out += source.slice(pos, at) + `\\begin{array}{${columns}}${rows.join(" \\\\ ")}\\end{array}`;
    pos = end + END.length;
  }
  return out + source.slice(pos);
}

function escapeHtml(text) {
  return String(text).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function checkCell(cell, total) {
  if (cell.length > MAX_CELL) throw new RenderError(413, `table cells can have at most ${MAX_CELL} characters`);
  total.chars += cell.length;
  if (total.chars > MAX_TABLE_TEXT) throw new RenderError(413, `tables can have at most ${MAX_TABLE_TEXT} characters of text`);
}

function parseTable(source, options) {
  let rows;
  let header = options.header;
  let align = [];
  const total = { chars: 0 };
  if (typeof source === "string") {
    if (source.length > MAX_SOURCE.table) throw new RenderError(413, `table source is longer than ${MAX_SOURCE.table} characters`);
    const lines = source.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
    if (lines.length > MAX_ROWS + 1) throw new RenderError(413, `tables can have at most ${MAX_ROWS} rows`);
    rows = [];
    for (const line of lines) {
      const cells = splitTop(line.replace(/^\|/, "").replace(/(?<!\\)\|$/, ""), "|", false).map((cell) => cell.trim().replace(/\\\|/g, "|"));
      if (cells.length > MAX_COLUMNS) throw new RenderError(413, `tables can have at most ${MAX_COLUMNS} columns`);
      if (cells.every((cell) => /^:?-{1,}:?$/.test(cell))) {
        align = cells.map((cell) => (cell.startsWith(":") && cell.endsWith(":") ? "CENTER" : cell.endsWith(":") ? "RIGHT" : "LEFT"));
        if (header === undefined) header = true;
        continue;
      }
      for (const cell of cells) checkCell(cell, total);
      rows.push(cells);
    }
  } else if (Array.isArray(source)) {
    if (source.length > MAX_ROWS) throw new RenderError(413, `tables can have at most ${MAX_ROWS} rows`);
    rows = source.map((row) => {
      if (!Array.isArray(row)) throw new RenderError(400, "each table row must be a list of cells");
      if (row.length > MAX_COLUMNS) throw new RenderError(413, `tables can have at most ${MAX_COLUMNS} columns`);
      return row.map((raw) => {
        let cell;
        if (raw === null || raw === undefined) cell = "";
        else if (typeof raw !== "object") cell = String(raw);
        else {
          try {
            cell = JSON.stringify(raw).slice(0, MAX_CELL + 1);
          } catch {
            throw new RenderError(400, "a table cell is too deeply nested");
          }
        }
        checkCell(cell, total);
        return cell;
      });
    });
  } else {
    throw new RenderError(400, "a table must be Markdown text or a list of rows");
  }
  if (rows.length === 0) throw new RenderError(400, "the table has no rows");
  if (rows.length > MAX_ROWS) throw new RenderError(413, `tables can have at most ${MAX_ROWS} rows`);
  const width = Math.max(...rows.map((row) => row.length));
  return { rows, width, header: header === undefined ? false : flag(header, "header", false), align };
}

function tableToDot({ rows, width, header, align }, ink) {
  const cell = (text, rowIndex, column) => {
    const bold = header && rowIndex === 0;
    // Control characters (other than tab and newline) break Graphviz's HTML label parser.
    const content = escapeHtml(text.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "")).replace(/\n/g, "<BR/>") || " ";
    return `<TD ALIGN="${align[column] || "LEFT"}"${bold ? ` BGCOLOR="${ink}22"` : ""}>${bold ? `<B>${content}</B>` : content}</TD>`;
  };
  const body = rows
    .map((row, r) => `<TR>${Array.from({ length: width }, (_, c) => cell(row[c] ?? "", r, c)).join("")}</TR>`)
    .join("");
  return `digraph{graph[pad=0];node[shape=plaintext,margin=0,fontname="Helvetica",fontsize=14];t[label=<<TABLE BORDER="1" CELLBORDER="1" CELLSPACING="0" CELLPADDING="6" COLOR="black">${body}</TABLE>>]}`;
}

// Checked on a flattened copy so quotes, "+" joins, comments and spaces can't hide a name or value.
const DOT_LIMITS = { peripheries: 10, sides: 100, penwidth: 100, fontsize: 500, labelfontsize: 500, arrowsize: 50 };

function flattenDot(source) {
  let out = "";
  let inQuote = false;
  let lineStart = true;
  for (let i = 0; i < source.length; i++) {
    const c = source[i];
    if (c === "\\" && (source[i + 1] === "\n" || (source[i + 1] === "\r" && source[i + 2] === "\n"))) {
      i += source[i + 1] === "\r" ? 2 : 1;
      continue;
    }
    if (inQuote) {
      if (c === "\\") {
        out += source[i + 1] ?? "";
        i += 1;
      } else if (c === '"') {
        inQuote = false;
      } else if (!/[\s+]/.test(c)) {
        out += c;
      }
      continue;
    }
    if (c === '"') {
      inQuote = true;
    } else if (c === "/" && source[i + 1] === "*") {
      const end = source.indexOf("*/", i + 2);
      i = end < 0 ? source.length : end + 1;
    } else if ((c === "/" && source[i + 1] === "/") || (c === "#" && lineStart)) {
      const end = source.indexOf("\n", i);
      i = end < 0 ? source.length : end - 1;
    } else if (!/[\s+<>]/.test(c)) {
      out += c;
    }
    if (c === "\n") lineStart = true;
    else if (!/\s/.test(c)) lineStart = false;
  }
  return out.toLowerCase();
}

function checkDot(source) {
  const flat = flattenDot(source);
  for (const m of flat.matchAll(/(peripheries|sides|penwidth|fontsize|labelfontsize|arrowsize)=(-?[0-9.]+(?:e[-+]?[0-9]+)?)/g)) {
    const limit = DOT_LIMITS[m[1]];
    if (Math.abs(Number(m[2])) > limit) throw new RenderError(400, `${m[1]} can be at most ${limit}`);
  }
}

function normalize(format, source, options = {}) {
  if (format !== "latex" && format !== "dot" && format !== "table") {
    throw new RenderError(400, 'format must be "latex", "dot" or "table"');
  }
  // Roblox's JSONEncode writes an empty table as [].
  if (Array.isArray(options) && options.length === 0) options = {};
  if (options === null || typeof options !== "object" || Array.isArray(options)) {
    throw new RenderError(400, "options must be an object");
  }
  if (format !== "table") {
    if (typeof source !== "string" || !source.trim()) throw new RenderError(400, "source must be a non-empty string");
    if (source.length > MAX_SOURCE[format]) throw new RenderError(413, `${format} source is longer than ${MAX_SOURCE[format]} characters`);
  }
  const type = options.type === undefined ? "png" : options.type;
  if (type !== "png" && type !== "svg") throw new RenderError(400, 'type must be "png" or "svg"');
  const engine = options.engine === undefined || options.engine === "" ? "dot" : options.engine;
  if (format === "dot" && !ENGINES.includes(engine)) {
    throw new RenderError(400, `engine must be one of ${ENGINES.join(", ")}`);
  }
  const common = {
    size: number(options.size, "size", 4, 256, 32),
    color: colour(options.color, "color", "#000000", false),
    background: colour(options.background, "background", "transparent", true),
    padding: number(options.padding, "padding", 0, 128, 8),
    type,
  };
  if (format === "table") {
    return { format: "dot", source: tableToDot(parseTable(source, options), common.color), engine: "dot", ...common };
  }
  if (format === "dot") {
    checkDot(source);
    return { format, source, engine, ...common };
  }
  // \tag lays out against a page width, which a standalone image doesn't have.
  if (/\\tag\b/.test(source)) throw new RenderError(400, "\\tag (equation numbers) isn't supported");
  return { format, source: tabularToArray(source), display: flag(options.display, "display", true), ...common };
}

// A process, not a thread: only SIGKILL can stop resvg mid-draw and free WebAssembly memory.
const MAX_MEMORY_BYTES = 700 * 1024 * 1024;
const MEMORY_CHECK_MS = 200;
const EXIT_WAIT_MS = 5000;
const RESTART_COST_MS = 1500;

let child = null;
let childReady = false;
let childJobs = 0;
let startTimer = null;
let exiting = 0;
let exitWait = null;
let running = null;
const waitingRuns = [];
const waitingPublic = [];
let runsInARow = 0;
let nextId = 1;

const waitingCount = () => waitingRuns.length + waitingPublic.length;

// The box swaps to zram, which VmRSS leaves out.
function memoryOf(pid) {
  try {
    const status = require("fs").readFileSync(`/proc/${pid}/status`, "utf8");
    const kb = (name) => Number(status.match(new RegExp(`^${name}:\\s+(\\d+)`, "m"))?.[1]) || 0;
    return (kb("VmRSS") + kb("VmSwap")) * 1024;
  } catch {
    return 0;
  }
}

const BUDGET_WINDOW_MS = 60 * 1000;
const BUDGETS = {
  public: 12000,
  run: 20000,
  allRuns: 60000,
};
const spent = new Map();

function spentOf(key, now = Date.now()) {
  const entry = spent.get(key);
  return entry && now - entry.start < BUDGET_WINDOW_MS ? entry.ms : 0;
}

function charge(key, ms, now = Date.now()) {
  const entry = spent.get(key);
  if (!entry || now - entry.start >= BUDGET_WINDOW_MS) spent.set(key, { start: now, ms });
  else entry.ms += ms;
}

setInterval(() => {
  const now = Date.now();
  for (const [key, entry] of spent) if (now - entry.start >= BUDGET_WINDOW_MS) spent.delete(key);
}, BUDGET_WINDOW_MS).unref();

function overBudget(entry) {
  if (entry.isRun) {
    return spentOf(`run:${entry.caller}`) >= BUDGETS.run || spentOf("allRuns") >= BUDGETS.allRuns;
  }
  return spentOf(`public:${entry.caller}`) >= BUDGETS.public;
}

function chargeJob(entry, ms) {
  if (entry.isRun) {
    charge(`run:${entry.caller}`, ms);
    charge("allRuns", ms);
  } else {
    charge(`public:${entry.caller}`, ms);
  }
}

const PENALTY_MS = 5 * 60 * 1000;
const penalties = new Map();

function penalized(entry, now = Date.now()) {
  return !entry.shared && penalties.get(entry.caller) > now;
}

function penalize(entry) {
  // A shared bucket is many callers; penalizing it would penalize everyone.
  if (entry.shared) return;
  const now = Date.now();
  for (const [key, until] of penalties) if (until <= now) penalties.delete(key);
  penalties.set(entry.caller, now + PENALTY_MS);
  for (const list of [waitingRuns, waitingPublic]) {
    for (const other of list.filter((e) => e.caller === entry.caller)) drop(other, penaltyError(entry.caller));
  }
}

function penaltyError(caller) {
  const wait = Math.max(1, Math.ceil(((penalties.get(caller) || Date.now()) - Date.now()) / 1000));
  const err = new RenderError(429, `a recent render of yours was too slow; try again in ${wait} s`);
  err.retryAfter = wait;
  return err;
}

// --permission doesn't cover native addons, so renderSvg.js must never let a file reference reach resvg.
function permissionArgs() {
  const flags = process.allowedNodeEnvironmentFlags;
  const enable = flags.has("--permission") ? "--permission" : flags.has("--experimental-permission") ? "--experimental-permission" : null;
  if (!enable || process.env.RENDER_NO_PERMISSIONS === "1") return [];
  const root = path.join(__dirname, "..");
  const readable = [
    path.join(__dirname, "renderWorker.js"),
    path.join(__dirname, "renderSvg.js"),
    path.join(root, "node_modules"),
    "/usr/share/fonts/truetype/dejavu",
  ];
  // One flag per path: Node 20.20 (the box) and newer ignore a comma-separated list.
  return [enable, "--allow-addons", ...readable.map((p) => `--allow-fs-read=${p}`)];
}

function startChild() {
  let proc;
  try {
    proc = fork(path.join(__dirname, "renderWorker.js"), [], {
      env: { NODE_ENV: "production" },
      execArgv: ["--max-old-space-size=256", ...permissionArgs()],
      serialization: "advanced",
      stdio: ["ignore", "ignore", "ignore", "ipc"],
    });
  } catch (err) {
    failStart(`couldn't start the renderer: ${err.message}`);
    return;
  }
  child = proc;
  childReady = false;
  childJobs = 0;
  try {
    os.setPriority(proc.pid, 10);
  } catch {}
  startTimer = setTimeout(() => retire(proc), START_TIMEOUT_MS);
  proc.on("message", (msg) => {
    if (child !== proc) return;
    if (msg.ready) {
      clearTimeout(startTimer);
      childReady = true;
      pump();
      return;
    }
    if (!running || msg.id !== running.id) return;
    childJobs += 1;
    // Retire before finish(), which would otherwise hand this process the next job.
    if (msg.recycle || childJobs >= RECYCLE_AFTER_JOBS) {
      if (msg.recycle) chargeJob(running, RESTART_COST_MS);
      retire(proc);
    }
    // Only the image bytes are trusted; a hijacked renderer mustn't pick the content type or status.
    if (msg.error) {
      const status = [400, 413, 500, 503].includes(msg.status) ? msg.status : 400;
      finish(new RenderError(status, String(msg.error).slice(0, 300)));
    } else if (!(msg.body instanceof Uint8Array)) {
      finish(new RenderError(500, "the renderer returned no image"));
    } else {
      finish(null, {
        body: Buffer.from(msg.body),
        contentType: running.job.type === "svg" ? "image/svg+xml" : "image/png",
        width: Number(msg.width) || 0,
        height: Number(msg.height) || 0,
      });
    }
  });
  let ended = false;
  const ended_ = () => {
    if (ended) return;
    ended = true;
    if (proc.killedByUs) {
      settleExit();
      return;
    }
    if (child !== proc) return;
    clearTimeout(startTimer);
    child = null;
    childReady = false;
    if (running) finish(new RenderError(503, "the renderer stopped"));
    else pump();
  };
  proc.on("exit", ended_);
  // A failed spawn (ENOENT, EAGAIN...) sends only "error", never "exit".
  proc.on("error", (err) => {
    if (proc.pid !== undefined || ended) return;
    ended = true;
    clearTimeout(startTimer);
    if (child === proc) failStart(`couldn't start the renderer: ${err.message}`);
  });
  idle(proc);
}

// Fail what's waiting instead of retrying in a tight loop.
function failStart(reason) {
  child = null;
  childReady = false;
  for (const list of [waitingRuns, waitingPublic]) {
    for (const entry of [...list]) drop(entry, new RenderError(503, reason), false);
  }
}

function settleExit() {
  exiting = Math.max(0, exiting - 1);
  if (exiting === 0) clearTimeout(exitWait);
  pump();
}

function idle(proc) {
  proc.unref();
  proc.channel?.unref?.();
}

function busy(proc) {
  proc.ref();
  proc.channel?.ref?.();
}

function retire(proc) {
  if (child === proc) {
    clearTimeout(startTimer);
    child = null;
    childReady = false;
  }
  if (!proc.killedByUs) {
    proc.killedByUs = true;
    if (proc.pid !== undefined) {
      exiting += 1;
      clearTimeout(exitWait);
      exitWait = setTimeout(() => {
        exiting = 0;
        pump();
      }, EXIT_WAIT_MS);
    }
    try {
      proc.kill("SIGKILL");
    } catch {}
  }
  if (!running) pump();
}

function finish(err, result) {
  const job = running;
  running = null;
  clearTimeout(job.timer);
  clearInterval(job.watch);
  chargeJob(job, Date.now() - job.startedAt);
  if (err) job.reject(err);
  else job.resolve(result);
  pump();
}

function nextJob() {
  for (;;) {
    const preferPublic = runsInARow >= 2 && waitingPublic.length > 0;
    const list = preferPublic || waitingRuns.length === 0 ? waitingPublic : waitingRuns;
    const entry = list.shift();
    if (!entry) return null;
    if (penalized(entry)) {
      settle(entry, penaltyError(entry.caller));
      continue;
    }
    if (overBudget(entry)) {
      settle(entry, budgetError());
      continue;
    }
    runsInARow = entry.isRun ? runsInARow + 1 : 0;
    return entry;
  }
}

function budgetError() {
  const err = new RenderError(429, "you've used this minute's render time; try again shortly");
  err.retryAfter = Math.ceil(BUDGET_WINDOW_MS / 1000);
  return err;
}

function settle(entry, err) {
  clearTimeout(entry.queueTimer);
  entry.signal?.removeEventListener?.("abort", entry.onAbort);
  entry.reject(err);
}

function pump() {
  if (running) return;
  if (waitingCount() === 0) {
    if (child) idle(child);
    return;
  }
  if (!child) {
    if (exiting > 0) return; // pumped again when the old one exits
    startChild();
    if (!child) return;
  }
  busy(child);
  if (!childReady) return; // pumped again once it has loaded
  const entry = nextJob();
  if (!entry) return pump();
  running = entry;
  clearTimeout(entry.queueTimer);
  entry.signal?.removeEventListener?.("abort", entry.onAbort);
  entry.startedAt = Date.now();
  const proc = child;
  entry.timer = setTimeout(() => {
    retire(proc);
    penalize(entry);
    finish(new RenderError(503, `render took longer than ${RENDER_TIMEOUT_MS / 1000} s`));
  }, RENDER_TIMEOUT_MS);
  entry.watch = setInterval(() => {
    if (memoryOf(proc.pid) > MAX_MEMORY_BYTES) {
      retire(proc);
      penalize(entry);
      finish(new RenderError(413, "the image needs too much memory to draw"));
    }
  }, MEMORY_CHECK_MS);
  const { format, source, display, engine, size, color, background, padding, type } = entry.job;
  proc.send({ id: entry.id, format, source, display, engine, size, color, background, padding, type });
}

function drop(entry, err, again = true) {
  const list = entry.isRun ? waitingRuns : waitingPublic;
  const index = list.indexOf(entry);
  if (index < 0) return;
  list.splice(index, 1);
  settle(entry, err);
  if (again) pump();
}

// isRun must come from the route's worker secret check, never from the caller string.
function enqueue(job, { caller, isRun = false, shared = false }, signal) {
  const entry = { job, caller, isRun, shared, signal, id: nextId++ };
  if (penalized(entry)) return Promise.reject(penaltyError(caller));
  if (overBudget(entry)) return Promise.reject(budgetError());
  const list = isRun ? waitingRuns : waitingPublic;
  const mine = list.filter((e) => e.caller === caller).length + (running?.caller === caller ? 1 : 0);
  const full = isRun ? waitingCount() >= MAX_WAITING : waitingPublic.length >= MAX_WAITING - RESERVED_FOR_RUNS;
  if (full || mine >= MAX_WAITING_PER_CALLER) {
    return Promise.reject(new RenderError(503, "the renderer is busy, try again shortly"));
  }
  return new Promise((resolve, reject) => {
    entry.resolve = resolve;
    entry.reject = reject;
    entry.queueTimer = setTimeout(() => drop(entry, new RenderError(503, "the renderer is busy, try again shortly")), QUEUE_TIMEOUT_MS);
    entry.onAbort = () => drop(entry, new RenderError(499, "request closed"));
    signal?.addEventListener?.("abort", entry.onAbort, { once: true });
    list.push(entry);
    pump();
  });
}

const cache = new Map();
let cacheBytes = 0;

function remember(key, value) {
  if (value.body.length > CACHE_MAX_ENTRY_BYTES) return;
  // Two identical requests at once both miss and both land here.
  const old = cache.get(key);
  if (old) {
    cache.delete(key);
    cacheBytes -= old.body.length + key.length;
  }
  cache.set(key, value);
  cacheBytes += value.body.length + key.length;
  while ((cacheBytes > CACHE_MAX_BYTES || cache.size > CACHE_MAX_ENTRIES) && cache.size > 0) {
    const [oldest, entry] = cache.entries().next().value;
    cache.delete(oldest);
    cacheBytes -= entry.body.length + oldest.length;
  }
}

async function render(format, source, options, { caller = "anonymous", isRun = false, shared = false, signal } = {}) {
  const job = normalize(format, source, options);
  const key = crypto.createHash("sha256").update(JSON.stringify(job)).digest("hex");
  const cached = cache.get(key);
  if (cached) {
    cache.delete(key);
    cache.set(key, cached);
    return cached;
  }
  const result = await enqueue(job, { caller, isRun, shared }, signal);
  remember(key, result);
  return result;
}

module.exports = { MAX_SOURCE, RUN_CALLER, RenderError, normalize, permissionArgs, render, splitTop, tabularToArray };
