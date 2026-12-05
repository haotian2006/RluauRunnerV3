const test = require("node:test");
const assert = require("node:assert/strict");

const { parseTarget, ImportError } = require("../src/github/import");

const ID = "803e0a6f36804e327c60347e52803359";
const REV = "0123456789abcdef0123456789abcdef01234567";

test("parses gist URLs", () => {
  const head = { mode: "gist", id: ID, rev: "HEAD", file: null };
  assert.deepEqual(parseTarget(`https://gist.github.com/Quenty/${ID}`), head);
  assert.deepEqual(parseTarget(`https://gist.github.com/${ID}`), head);
  assert.deepEqual(parseTarget(`https://gist.github.com/Quenty/${ID}/${REV}`), { ...head, rev: REV });
  assert.deepEqual(parseTarget(`https://gist.githubusercontent.com/Quenty/${ID}/raw/Rx%20Camera.lua`), {
    ...head,
    file: "Rx Camera.lua",
  });
  assert.deepEqual(parseTarget(`https://gist.githubusercontent.com/Quenty/${ID}/raw/${REV}/a.lua`), {
    ...head,
    rev: REV,
    file: "a.lua",
  });
});

test("parses Pastebin URLs", () => {
  for (const url of ["https://pastebin.com/0C343n0d", "https://pastebin.com/raw/0C343n0d", "https://www.pastebin.com/dl/0C343n0d"]) {
    assert.deepEqual(parseTarget(url), { mode: "pastebin", id: "0C343n0d" });
  }
});

test("rejects malformed gist and Pastebin URLs", () => {
  for (const bad of [
    "https://gist.github.com/Quenty",
    `https://gist.github.com/Quenty/${ID}/revisions`,
    `https://gist.githubusercontent.com/Quenty/${ID}/raw`,
    "https://pastebin.com/",
    "https://pastebin.com/u/someone/extra",
    "https://pastebin.com/raw/../x",
  ]) {
    assert.throws(() => parseTarget(bad), ImportError, bad);
  }
});
