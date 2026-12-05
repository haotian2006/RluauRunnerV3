const crypto = require("crypto");
const fs = require("fs");
const path = require("path");

const { logBot } = require("./log");

const STORE_DIR = process.env.SHARE_DIR || path.join(
  process.env.STATE_DIRECTORY || path.join(__dirname, "..", "data"),
  "shares",
);
const TTL_MS = Number(process.env.SHARE_TTL_DAYS || 7) * 24 * 60 * 60 * 1000;
const MAX_STATE_CHARS = Number(process.env.SHARE_MAX_CHARS || 64 * 1024);
const TOTAL_BYTES = Number(process.env.SHARE_TOTAL_BYTES || 200 * 1024 * 1024);
const SWEEP_INTERVAL_MS = 10 * 60 * 1000;
const ID_PATTERN = /^[0-9a-f]{20}$/;
const STATE_PATTERN = /^[A-Za-z0-9_-]+$/;
const MAX_EXPIRED_IDS = 10000;

/** id -> { filePath, bytes, expiresAt, hash } */
const entries = new Map();
/** sha256 of a state -> id */
const idsByHash = new Map();
// Ids removed by age or budget, so an old link can say "expired" instead of "unknown".
const expiredIds = new Set();
let totalBytes = 0;
let started = false;

function rememberExpired(id) {
  if (expiredIds.size >= MAX_EXPIRED_IDS) expiredIds.delete(expiredIds.values().next().value);
  expiredIds.add(id);
}

function drop(id, expired = true) {
  const entry = entries.get(id);
  if (!entry) return;
  entries.delete(id);
  if (idsByHash.get(entry.hash) === id) idsByHash.delete(entry.hash);
  totalBytes -= entry.bytes;
  fs.rm(entry.filePath, { force: true }, () => {});
  if (expired) rememberExpired(id);
}

function sweep() {
  const now = Date.now();
  for (const [id, entry] of entries) if (entry.expiresAt <= now) drop(id);
}

function makeRoom(bytes) {
  const byAge = [...entries].sort((a, b) => a[1].expiresAt - b[1].expiresAt);
  for (const [id] of byAge) {
    if (totalBytes + bytes <= TOTAL_BYTES) break;
    drop(id);
  }
}

function hashState(state) {
  return crypto.createHash("sha256").update(state).digest("hex");
}

function start() {
  if (started) return;
  started = true;
  fs.mkdirSync(STORE_DIR, { recursive: true, mode: 0o700 });
  const now = Date.now();
  for (const name of fs.readdirSync(STORE_DIR)) {
    const id = name.replace(/\.txt$/, "");
    const filePath = path.join(STORE_DIR, name);
    if (!ID_PATTERN.test(id) || !name.endsWith(".txt")) continue;
    try {
      const stat = fs.statSync(filePath);
      const expiresAt = stat.mtimeMs + TTL_MS;
      if (!stat.isFile() || expiresAt <= now || stat.size > MAX_STATE_CHARS) {
        fs.rmSync(filePath, { force: true });
        continue;
      }
      const hash = hashState(fs.readFileSync(filePath, "utf8"));
      entries.set(id, { filePath, bytes: stat.size, expiresAt, hash });
      idsByHash.set(hash, id);
      totalBytes += stat.size;
    } catch {}
  }
  setInterval(sweep, SWEEP_INTERVAL_MS).unref();
  logBot("Share Store", `${entries.size} short link(s) kept in ${STORE_DIR}`);
}

function validState(state) {
  return typeof state === "string" && state.length > 0 && state.length <= MAX_STATE_CHARS && STATE_PATTERN.test(state);
}

// The file's mtime is the lifetime's start, so touching it keeps the new expiry across restarts.
function reuseShare(state) {
  start();
  if (!validState(state)) return null;
  const hash = hashState(state);
  const id = idsByHash.get(hash);
  const entry = id && entries.get(id);
  if (!entry || entry.expiresAt <= Date.now()) return null;
  const now = new Date();
  try {
    fs.utimesSync(entry.filePath, now, now);
  } catch {
    drop(id);
    return null;
  }
  entry.expiresAt = now.getTime() + TTL_MS;
  return { id, expiresAt: entry.expiresAt, reused: true };
}

function putShare(state) {
  start();
  if (!validState(state)) throw new Error("invalid share state");
  const reused = reuseShare(state);
  if (reused) return reused;
  const hash = hashState(state);
  const bytes = Buffer.byteLength(state, "utf8");
  makeRoom(bytes);
  let id;
  do id = crypto.randomBytes(10).toString("hex");
  while (entries.has(id));
  const filePath = path.join(STORE_DIR, `${id}.txt`);
  fs.writeFileSync(filePath, state, { mode: 0o600 });
  const expiresAt = Date.now() + TTL_MS;
  entries.set(id, { filePath, bytes, expiresAt, hash });
  idsByHash.set(hash, id);
  totalBytes += bytes;
  return { id, expiresAt, reused: false };
}

/** { state, expiresAt } for a live id, { expired: true } for an old one, null otherwise. */
function getShare(id) {
  start();
  if (typeof id !== "string" || !ID_PATTERN.test(id)) return null;
  const entry = entries.get(id);
  if (!entry) return expiredIds.has(id) ? { expired: true } : null;
  if (entry.expiresAt <= Date.now()) {
    drop(id);
    return { expired: true };
  }
  try {
    return { state: fs.readFileSync(entry.filePath, "utf8"), expiresAt: entry.expiresAt };
  } catch {
    drop(id);
    return { expired: true };
  }
}

function shareStoreStats() {
  return { entries: entries.size, bytes: totalBytes, budgetBytes: TOTAL_BYTES, ttlMs: TTL_MS };
}

module.exports = { MAX_STATE_CHARS, TTL_MS, getShare, putShare, reuseShare, shareStoreStats, start, validState };
