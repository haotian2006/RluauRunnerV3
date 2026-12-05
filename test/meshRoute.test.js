process.env.ROBLOX_ASSET_API_KEY = "test-key";

const test = require("node:test");
const assert = require("node:assert/strict");

const { SECRET_TOKEN } = require("../src/state");
const { registerAssetRoutes, _meshCache, _meshLimit, _resetMeshLimit } = require("../src/http/routes/assets");

function meshRoute() {
  let handlers;
  registerAssetRoutes({
    get(path, ...hs) {
      if (path === "/mesh/:id") handlers = hs;
    },
  });
  return async (req) => {
    const res = {
      statusCode: 200,
      body: null,
      headers: {},
      status(code) {
        this.statusCode = code;
        return this;
      },
      set(k, v) {
        this.headers[k] = v;
        return this;
      },
      json(body) {
        this.body = body;
        return this;
      },
      send(body) {
        this.body = body;
        return this;
      },
      setHeader(k, v) {
        this.headers[k] = v;
      },
    };
    req.headers ??= { "x-secret-token": SECRET_TOKEN };
    req.query ??= {};
    let pending;
    handlers[0](req, res, () => {
      pending = handlers[1](req, res);
    });
    await pending;
    return res;
  };
}

function stubFetch(t, routes) {
  const calls = [];
  t.mock.method(global, "fetch", async (url, init) => {
    const href = String(url);
    calls.push({ href, init });
    const make = routes.find(([prefix]) => href.startsWith(prefix))?.[1];
    if (!make) throw new Error(`unexpected fetch ${href}`);
    return make();
  });
  return calls;
}

const located = (location) => () => new Response(JSON.stringify({ location }), { status: 200 });
const MESH = Buffer.from("version 2.00\n\x0c\x00\x24\x0c", "latin1");

test("mesh route needs the worker secret and a numeric id", async () => {
  const route = meshRoute();
  const denied = await route({ params: { id: "1" }, headers: {} });
  assert.notEqual(denied.statusCode, 200);
  const bad = await route({ params: { id: "1;rm" } });
  assert.equal(bad.statusCode, 400);
});

test("mesh route downloads once, caches, and only returns mesh files", async (t) => {
  _meshCache.clear();
  const calls = stubFetch(t, [
    ["https://apis.roblox.com/", located("https://c1.rbxcdn.com/mesh")],
    ["https://c1.rbxcdn.com/", () => new Response(MESH)],
  ]);
  const route = meshRoute();
  const first = await route({ params: { id: "77" } });
  assert.equal(first.statusCode, 200);
  assert.deepEqual(first.body, MESH);
  assert.equal(calls[0].init.redirect, "error");
  const second = await route({ params: { id: "77" } });
  assert.deepEqual(second.body, MESH);
  assert.equal(calls.length, 2, "second request served from cache");

  t.mock.restoreAll();
  stubFetch(t, [
    ["https://apis.roblox.com/", located("https://c1.rbxcdn.com/png")],
    ["https://c1.rbxcdn.com/", () => new Response(Buffer.from("\x89PNG\r\n\x1a\n", "latin1"))],
  ]);
  const notMesh = await route({ params: { id: "78" } });
  assert.equal(notMesh.statusCode, 415);
});

test("mesh route accepts contentdelivery.roblox.com but not lookalikes", async (t) => {
  _meshCache.clear();
  stubFetch(t, [
    ["https://apis.roblox.com/", located("https://contentdelivery.roblox.com/v1/mesh")],
    ["https://contentdelivery.roblox.com/", () => new Response(MESH)],
  ]);
  const route = meshRoute();
  const ok = await route({ params: { id: "95" } });
  assert.equal(ok.statusCode, 200);

  t.mock.restoreAll();
  stubFetch(t, [["https://apis.roblox.com/", located("https://contentdelivery.roblox.com.evil.example/mesh")]]);
  const lookalike = await route({ params: { id: "96" } });
  assert.equal(lookalike.statusCode, 502);
});

test("mesh route refuses off-Roblox links and oversized files", async (t) => {
  _meshCache.clear();
  stubFetch(t, [["https://apis.roblox.com/", located("https://evil.example/mesh")]]);
  const route = meshRoute();
  const off = await route({ params: { id: "90" } });
  assert.equal(off.statusCode, 502);

  t.mock.restoreAll();
  stubFetch(t, [
    ["https://apis.roblox.com/", located("https://c1.rbxcdn.com/big")],
    ["https://c1.rbxcdn.com/", () => new Response(Buffer.alloc(9 * 1024 * 1024))],
  ]);
  const big = await route({ params: { id: "91" } });
  assert.equal(big.statusCode, 413);
});

test("mesh downloads are capped per minute and cached hits stay free", async (t) => {
  _meshCache.clear();
  _resetMeshLimit();
  const perMinute = _meshLimit.perMinute;
  _meshLimit.perMinute = 2;
  t.after(() => {
    _meshLimit.perMinute = perMinute;
    _resetMeshLimit();
  });
  stubFetch(t, [
    ["https://apis.roblox.com/", located("https://c1.rbxcdn.com/mesh")],
    ["https://c1.rbxcdn.com/", () => new Response(MESH)],
  ]);
  const route = meshRoute();
  assert.equal((await route({ params: { id: "201" } })).statusCode, 200);
  assert.equal((await route({ params: { id: "202" } })).statusCode, 200);
  const limited = await route({ params: { id: "203" } });
  assert.equal(limited.statusCode, 429);
  assert.ok(Number(limited.headers["Retry-After"]) > 0);
  assert.equal((await route({ params: { id: "201" } })).statusCode, 200, "cached mesh still served");
});

test("a Roblox 429 pauses mesh downloads", async (t) => {
  _meshCache.clear();
  _resetMeshLimit();
  t.after(_resetMeshLimit);
  const calls = stubFetch(t, [["https://apis.roblox.com/", () => new Response("", { status: 429 })]]);
  const route = meshRoute();
  assert.equal((await route({ params: { id: "301" } })).statusCode, 503);
  const paused = await route({ params: { id: "302" } });
  assert.equal(paused.statusCode, 429);
  assert.equal(calls.length, 1, "no request sent while paused");
});
