const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

// Before the store loads: a scratch folder and a ~0.2 s lifetime so expiry is testable.
process.env.SHARE_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "share-test-"));
process.env.DAILY_ACTIVITY_FILE = path.join(process.env.SHARE_DIR, "daily-activity.json");
process.env.SHARE_TTL_DAYS = String(0.2 / 86400);
process.env.SHARE_MAX_CHARS = "1000";
process.env.ENABLE_WEB = "true";
process.env.ENABLE_DISCORD = "false";

const express = require("express");
const { getShare, putShare, validState } = require("../src/shareStore");
const { registerShareRoutes } = require("../src/http/routes/share");

test("a stored state comes back by id, then expires", async () => {
  const { id } = putShare("abc_DEF-123");
  assert.match(id, /^[0-9a-f]{20}$/);
  assert.strictEqual(getShare(id).state, "abc_DEF-123");
  await new Promise(resolve => setTimeout(resolve, 300));
  assert.deepStrictEqual(getShare(id), { expired: true });
});

test("sharing the same state again reuses its id and restarts its lifetime", async () => {
  const first = putShare("same_state");
  assert.strictEqual(first.reused, false);
  await new Promise(resolve => setTimeout(resolve, 120));
  const again = putShare("same_state");
  assert.strictEqual(again.id, first.id);
  assert.strictEqual(again.reused, true);
  assert.ok(again.expiresAt > first.expiresAt);
  // Past the first lifetime but inside the restarted one.
  await new Promise(resolve => setTimeout(resolve, 120));
  assert.strictEqual(getShare(first.id).state, "same_state");
  assert.notStrictEqual(putShare("other_state").id, first.id);
});

test("only base64url states within the size cap are accepted", () => {
  assert.ok(validState("ok_state-1"));
  assert.ok(!validState(""));
  assert.ok(!validState("has space"));
  assert.ok(!validState("<script>"));
  assert.ok(!validState("a".repeat(1001)));
  assert.throws(() => putShare("bad state"));
});

test("unknown and malformed ids are not found", () => {
  assert.strictEqual(getShare("0123456789abcdef0123"), null);
  assert.strictEqual(getShare("../etc/passwd"), null);
});

test("routes store, read back and rate limit", async () => {
  const app = express();
  app.use(express.json({ limit: "1mb" }));
  registerShareRoutes(app);
  const server = app.listen(0);
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const post = state => fetch(`${base}/share`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ state }) });
    const made = await post("route_state");
    assert.strictEqual(made.status, 200);
    const { id } = await made.json();
    const read = await fetch(`${base}/share/${id}`);
    assert.strictEqual((await read.json()).state, "route_state");
    assert.strictEqual((await fetch(`${base}/share/0123456789abcdef0123`)).status, 404);
    assert.strictEqual((await post("not valid!")).status, 400);
    assert.strictEqual((await post("a".repeat(1001))).status, 413);
    // 10 a minute per caller: one used above, nine more pass, the next is refused.
    for (let i = 0; i < 8; i++) assert.strictEqual((await post(`s${i}`)).status, 200);
    const last = await post("last_state");
    assert.strictEqual(last.status, 200);
    const lastId = (await last.json()).id;
    const limited = await post("one_too_many");
    assert.strictEqual(limited.status, 429);
    assert.ok(Number(limited.headers.get("retry-after")) > 0);
    // Code that already has a link still gets it back while limited, since nothing new is stored.
    // The newest link is reused because the test TTL is 0.2 s.
    const again = await post("last_state");
    assert.strictEqual(again.status, 200);
    const reused = await again.json();
    assert.strictEqual(reused.id, lastId);
    assert.strictEqual(reused.reused, true);
  } finally {
    server.close();
  }
});
