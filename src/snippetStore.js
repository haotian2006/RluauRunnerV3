const fs = require("fs");
const path = require("path");

const { logBot } = require("./log");

const STORE_DIR = process.env.SNIPPET_DIR || path.join(
  process.env.STATE_DIRECTORY || path.join(__dirname, "..", "data"),
  "snippets",
);
// One select menu holds 25 options.
const MAX_SNIPPETS = 25;
const MAX_CODE = 4000;
const TOTAL_BYTES = Number(process.env.SNIPPET_TOTAL_BYTES || 100 * 1024 * 1024);
const NAME_PATTERN = /^[a-z0-9_-]{1,32}$/;
const USER_PATTERN = /^\d{1,25}$/;
const PLACEHOLDER = /\{CODE\}/gi;

function normalizeName(name) {
  return String(name || "").trim().toLowerCase().replace(/\s+/g, "-");
}

function validateName(name) {
  if (!NAME_PATTERN.test(name)) {
    throw new Error("Snippet names are 1-32 characters: letters, digits, `-` and `_`.");
  }
}

function filePath(userId) {
  if (!USER_PATTERN.test(userId)) throw new Error("Invalid user id");
  return path.join(STORE_DIR, `${userId}.json`);
}

function read(userId) {
  try {
    const data = JSON.parse(fs.readFileSync(filePath(userId), "utf8"));
    return Array.isArray(data) ? data : [];
  } catch (error) {
    if (error.code !== "ENOENT") logBot("Snippet Read Failed", `${userId}: ${error.message}`);
    return [];
  }
}

/** Lazily scanned so the stats page never reads every file. */
let index = null;

function fileSize(file) {
  try {
    return fs.statSync(file).size;
  } catch {
    return 0;
  }
}

function getIndex() {
  if (index) return index;
  index = { bytes: 0, counts: new Map() };
  try {
    for (const name of fs.readdirSync(STORE_DIR)) {
      if (!name.endsWith(".json")) continue;
      const userId = name.slice(0, -5);
      if (!USER_PATTERN.test(userId)) continue;
      index.bytes += fileSize(path.join(STORE_DIR, name));
      index.counts.set(userId, read(userId).length);
    }
  } catch (error) {
    if (error.code !== "ENOENT") logBot("Snippet Scan Failed", error.message);
  }
  return index;
}

function write(userId, snippets) {
  const target = filePath(userId);
  const stats = getIndex();
  const before = fileSize(target);
  const body = snippets.length ? JSON.stringify(snippets) : "";
  const after = Buffer.byteLength(body);
  if (after > before && stats.bytes - before + after > TOTAL_BYTES) {
    throw new Error("Snippet storage is full right now. Try again later.");
  }
  fs.mkdirSync(STORE_DIR, { recursive: true });
  if (body) {
    const temp = `${target}.${process.pid}.tmp`;
    fs.writeFileSync(temp, body);
    fs.renameSync(temp, target);
    stats.counts.set(userId, snippets.length);
  } else {
    fs.rmSync(target, { force: true });
    stats.counts.delete(userId);
  }
  stats.bytes += after - before;
}

function snippetStoreStats() {
  const stats = getIndex();
  let snippets = 0;
  for (const count of stats.counts.values()) snippets += count;
  return {
    users: stats.counts.size,
    snippets,
    bytes: stats.bytes,
    budgetBytes: TOTAL_BYTES,
    perUser: MAX_SNIPPETS,
  };
}

/** Test seam. */
function resetIndex() {
  index = null;
}

function listSnippets(userId) {
  return read(userId).sort((a, b) => a.name.localeCompare(b.name));
}

function getSnippet(userId, name) {
  const key = normalizeName(name);
  return read(userId).find((s) => s.name === key) || null;
}

/** @returns {{ name: string, replaced: boolean }} */
function saveSnippet(userId, name, code, previousName = null) {
  const key = normalizeName(name);
  validateName(key);
  if (!code.trim()) throw new Error("A snippet needs some code.");
  if (code.length > MAX_CODE) throw new Error(`Snippets are capped at ${MAX_CODE} characters.`);

  const previous = previousName ? normalizeName(previousName) : null;
  const snippets = read(userId).filter((s) => s.name !== previous || s.name === key);
  const index = snippets.findIndex((s) => s.name === key);
  const replaced = index !== -1;
  if (replaced && previous && previous !== key) {
    throw new Error(`You already have a snippet named \`${key}\`.`);
  }
  if (!replaced && snippets.length >= MAX_SNIPPETS) {
    throw new Error(`You already have ${MAX_SNIPPETS} snippets. Delete one with \`/snippet action:delete\` first.`);
  }
  const entry = { name: key, code, updatedAt: Date.now() };
  if (replaced) snippets[index] = entry;
  else snippets.push(entry);
  write(userId, snippets);
  return { name: key, replaced };
}

function deleteSnippet(userId, name) {
  const key = normalizeName(name);
  const snippets = read(userId);
  const kept = snippets.filter((s) => s.name !== key);
  if (kept.length === snippets.length) return false;
  write(userId, kept);
  return true;
}

/** {CODE} marks where the code goes; a snippet without it runs before the code. */
function applySnippet(template, code) {
  PLACEHOLDER.lastIndex = 0;
  if (PLACEHOLDER.test(template)) return template.replace(PLACEHOLDER, () => code);
  return code ? `${template}\n${code}` : template;
}

module.exports = {
  MAX_CODE,
  MAX_SNIPPETS,
  applySnippet,
  deleteSnippet,
  getSnippet,
  listSnippets,
  normalizeName,
  resetIndex,
  saveSnippet,
  snippetStoreStats,
};
