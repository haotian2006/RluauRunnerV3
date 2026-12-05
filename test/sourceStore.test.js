process.env.STORE_COMPILE_SOURCE = "true";
process.env.COMPILE_SOURCE_MAX_BYTES = "64";
process.env.COMPILE_SOURCE_TOTAL_BYTES = "100";

const crypto = require("crypto");
const fs = require("fs");
const { PassThrough } = require("stream");
const test = require("node:test");
const assert = require("node:assert/strict");
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");

process.env.COMPILE_SOURCE_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "source-store-test-"));
test.after(() => fs.rmSync(process.env.COMPILE_SOURCE_DIR, { recursive: true, force: true }));

const { CALLBACK_URL } = require("../src/config");
const { PLAYGROUND_URL } = require("../src/config");
const {
  getSource,
  purgeStaleFiles,
  readSource,
  playgroundUrlFor,
  getSourceUrl,
  releaseToken,
  storeSource,
} = require("../src/sourceStore");
const { STORE_DIR } = require("../src/sourceStore");
const { registerSourceRoutes } = require("../src/http/routes/source");

function idFromUrl(url) {
  return url.slice(url.lastIndexOf("/") + 1);
}

function routesForTest() {
  const routes = {};
  const app = {
    get(path, ...handlers) {
      routes[path] = handlers.at(-1);
    },
    post() {},
  };
  registerSourceRoutes(app);
  return routes;
}

function responseForTest() {
  return Object.assign(new PassThrough(), {
    statusCode: 200,
    headers: {},
    body: null,
    redirectedTo: null,
    headersSent: false,
    setHeader(name, value) {
      this.headers[name] = value;
    },
    removeHeader(name) {
      delete this.headers[name];
    },
    status(code) {
      this.statusCode = code;
      return this;
    },
    type(value) {
      this.headers["Content-Type"] = value;
      return this;
    },
    send(body) {
      this.body = body;
      return this;
    },
    redirect(code, location) {
      this.statusCode = code;
      this.redirectedTo = location;
      return this;
    },
  });
}

test("a stored source is reachable by its token and its id", async () => {
  const url = storeSource("token-a", "print('hi')");
  assert.ok(url.startsWith(`${CALLBACK_URL}/source/`));
  assert.equal(getSourceUrl("token-a"), url);

  const entry = getSource(idFromUrl(url));
  assert.equal((await readSource(entry)).toString("utf8"), "print('hi')");
  // Stored packed: the bytes on disk are not the source.
  assert.notEqual(fs.readFileSync(entry.filePath, "utf8"), "print('hi')");
  assert.equal(entry.rawBytes, "print('hi')".length);
  releaseToken("token-a");
});

function afterRestart(code) {
  const child = spawnSync(process.execPath, ["-e", code], {
    cwd: path.join(__dirname, ".."),
    env: process.env,
    encoding: "utf8",
    timeout: 10000,
  });
  assert.equal(child.status, 0, child.error?.message || child.stderr || child.stdout);
}

test("a fresh process can read a saved link without restoring interaction tokens", () => {
  const url = storeSource("token-restart", "print('restart')");
  const id = idFromUrl(url);
  afterRestart(`
    const assert = require('node:assert/strict');
    const store = require('./src/sourceStore');
    assert.equal(store.getSourceUrl('token-restart'), null);
    const entry = store.getSource(${JSON.stringify(id)});
    assert.ok(entry);
    assert.ok(store.storeStats().bytes <= 100);
    store.readSource(entry).then(source => {
      assert.equal(source.toString('utf8'), "print('restart')");
    }).catch(err => { console.error(err); process.exitCode = 1; });
  `);
  releaseToken("token-restart");
});

test("restarting does not extend the expiry of a saved source", () => {
  const url = storeSource("token-restart-expired", "print('expired')");
  const id = idFromUrl(url);
  const filePath = getSource(id).filePath;
  const old = new Date(Date.now() - 1000 * 60 * 60 * 48);
  fs.utimesSync(filePath, old, old);
  afterRestart(`
    const assert = require('node:assert/strict');
    const store = require('./src/sourceStore');
    assert.equal(store.getSource(${JSON.stringify(id)}), null);
    assert.equal(store.wasExpired(${JSON.stringify(id)}), true);
  `);
  releaseToken("token-restart-expired");
});

test("storing again for the same token drops the earlier copy", () => {
  const first = storeSource("token-b", "print('one')");
  const second = storeSource("token-b", "print('two')");

  assert.notEqual(first, second);
  assert.equal(getSource(idFromUrl(first)), null);
  assert.ok(getSource(idFromUrl(second)));
  assert.equal(getSourceUrl("token-b"), second);
  releaseToken("token-b");
});

test("a source over the per-entry cap is not stored at all", () => {
  assert.equal(storeSource("token-c", "x".repeat(65)), null);
  assert.equal(getSourceUrl("token-c"), null);
});

test("an oversized rerun clears the link the first run left behind", () => {
  storeSource("token-d", "print('small')");
  assert.equal(storeSource("token-d", "x".repeat(65)), null);
  assert.equal(getSourceUrl("token-d"), null);
});

// Random bytes, because the budget counts what the disk holds and a run of one
// character packs down to nothing.
function incompressible() {
  return crypto.randomBytes(48).toString("base64").slice(0, 64);
}

test("the oldest sources are evicted once the total budget is passed", () => {
  const oldest = storeSource("token-e", incompressible());
  let newest;
  for (let i = 0; i < 4; i++) {
    newest = storeSource(`token-f${i}`, incompressible());
  }

  assert.equal(getSource(idFromUrl(oldest)), null);
  assert.ok(getSource(idFromUrl(newest)));
  for (let i = 0; i < 4; i++) releaseToken(`token-f${i}`);
});

test("an expired source is gone from both indexes", () => {
  const url = storeSource("token-g", "print('bye')");
  const entry = getSource(idFromUrl(url));
  entry.expiresAt = Date.now() - 1;

  assert.equal(getSource(idFromUrl(url)), null);
  assert.equal(getSourceUrl("token-g"), null);
});

test("the raw route serves the stored text as plain text", async () => {
  const url = storeSource("token-h", "print('raw')");
  const id = idFromUrl(url);
  const res = responseForTest();
  res.setHeader("Access-Control-Allow-Origin", "*");

  await routesForTest()["/raw/:id"]({ params: { id } }, res);

  assert.equal(res.body.toString("utf8"), "print('raw')");
  assert.equal(res.headers["Content-Type"], "text/plain; charset=utf-8");
  assert.equal(res.headers["X-Content-Type-Options"], "nosniff");
  // The playground is on another origin and has to fetch this.
  assert.equal(res.headers["Access-Control-Allow-Origin"], "*");
  releaseToken("token-h");
});

test("an id that was never stored answers with runnable Luau", () => {
  const res = responseForTest();
  routesForTest()["/raw/:id"]({ params: { id: "aaaaaaaa-0000" } }, res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body, `error("DOES NOT EXIST")`);
  assert.equal(res.headers["X-Source-Status"], "unknown");
});

test("an id whose source expired says so instead of denying it existed", () => {
  const url = storeSource("token-j", "print('gone')");
  const id = idFromUrl(url);
  getSource(id).expiresAt = Date.now() - 1;
  getSource(id);

  const res = responseForTest();
  routesForTest()["/raw/:id"]({ params: { id } }, res);
  assert.equal(res.body, `error("EXPIRED")`);
  assert.equal(res.headers["X-Source-Status"], "expired");
});

test("a path that is not an id shape never reaches the store", () => {
  const res = responseForTest();
  routesForTest()["/raw/:id"]({ params: { id: "../../etc/passwd" } }, res);
  assert.equal(res.body, `error("DOES NOT EXIST")`);
});

test("the source route does not leak the id to other origins", () => {
  const url = storeSource("token-i", "print('cors')");
  const res = responseForTest();
  res.setHeader("Access-Control-Allow-Origin", "*");

  routesForTest()["/source/:id"]({ params: { id: idFromUrl(url) } }, res);
  assert.equal(res.headers["Access-Control-Allow-Origin"], undefined);
  assert.equal(res.headers["Referrer-Policy"], "no-referrer");
  releaseToken("token-i");
});

test("the playground link carries only the id, not this host address", () => {
  const link = playgroundUrlFor("abc-123");
  if (!PLAYGROUND_URL) {
    assert.equal(link, null);
    return;
  }
  assert.ok(link.endsWith("source=abc-123"));
  assert.ok(!link.includes(CALLBACK_URL));
});

test("a stale file left on disk is purged, and a live one is not", () => {
  const url = storeSource("token-purge", "print('keep')");
  const live = getSource(idFromUrl(url));

  const legacy = path.join(STORE_DIR, "deadbeef.luau");
  const old = path.join(STORE_DIR, "deadbeef2.luau.zst");
  fs.writeFileSync(legacy, "print('old format')");
  fs.writeFileSync(old, Buffer.from([1, 2, 3]));
  const longAgo = new Date(Date.now() - 1000 * 60 * 60 * 48);
  fs.utimesSync(old, longAgo, longAgo);

  const result = purgeStaleFiles();

  assert.equal(fs.existsSync(legacy), false, "the old format always goes");
  assert.equal(fs.existsSync(old), false, "and so does anything past the TTL");
  assert.ok(result.removed >= 2);
  assert.equal(fs.existsSync(live.filePath), true, "a tracked file stays");
  releaseToken("token-purge");
});
