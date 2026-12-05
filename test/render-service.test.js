const test = require("node:test");
const assert = require("node:assert");
const path = require("path");
const os = require("os");
const http = require("http");
const { spawn } = require("child_process");

const SOCKET =
  process.platform === "win32"
    ? `\\\\.\\pipe\\luau-render-test-${process.pid}`
    : path.join(os.tmpdir(), `luau-render-test-${process.pid}.sock`);

process.env.RENDER_SOCKET = SOCKET;
const { render, usesService } = require("../src/renderClient");
const { RenderError } = require("../src/render");

let service;

test.before(async () => {
  service = spawn(process.execPath, [path.join(__dirname, "..", "src", "renderService.js"), SOCKET], {
    stdio: ["ignore", "pipe", "inherit"],
  });
  await new Promise((resolve, reject) => {
    service.once("exit", (code) => reject(new Error(`service exited with ${code}`)));
    service.stdout.on("data", (chunk) => {
      if (String(chunk).includes("listening")) resolve();
    });
  });
});

test.after(() => {
  service?.kill();
});

test("jobs go to the service and come back as images", async () => {
  assert.strictEqual(usesService(), true);
  const png = await render("latex", "x^2 + y^2 = z^2", {}, { caller: "tester" });
  assert.strictEqual(png.contentType, "image/png");
  assert.deepStrictEqual([...png.body.subarray(1, 4)], [...Buffer.from("PNG")]);
  assert.ok(png.width > 0 && png.height > 0);

  const svg = await render("dot", "digraph { a -> b }", { type: "svg" }, { caller: "tester" });
  assert.strictEqual(svg.contentType, "image/svg+xml");
  assert.match(svg.body.toString("utf8"), /^<svg /);

  const table = await render("table", [["a", "b"], ["1", "2"]], {}, { caller: "tester" });
  assert.strictEqual(table.contentType, "image/png");
});

test("render errors keep their status and message", async () => {
  await assert.rejects(
    render("latex", "\\frac{", {}, { caller: "tester" }),
    (err) => err instanceof RenderError && err.status === 400,
  );
  await assert.rejects(
    render("nope", "x", {}, { caller: "tester" }),
    (err) => err instanceof RenderError && err.status === 400,
  );
});

test("the service answers only POST /render and refuses bad bodies", async () => {
  const ask = (method, url, body) =>
    new Promise((resolve, reject) => {
      const req = http.request({ socketPath: SOCKET, path: url, method }, (res) => {
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () => resolve({ status: res.statusCode, body: Buffer.concat(chunks).toString("utf8") }));
      });
      req.on("error", reject);
      req.end(body);
    });
  assert.strictEqual((await ask("GET", "/render")).status, 404);
  assert.strictEqual((await ask("POST", "/other", "{}")).status, 404);
  assert.strictEqual((await ask("POST", "/render", "{not json")).status, 400);
  const big = await ask("POST", "/render", "x".repeat(600 * 1024)).catch(() => ({ status: 413 }));
  assert.strictEqual(big.status, 413);
});

test("an aborted caller drops its job, and the service keeps working", async () => {
  const controller = new AbortController();
  const pending = render("dot", "digraph { a -> b -> c }", {}, { caller: "quitter", signal: controller.signal });
  controller.abort();
  await assert.rejects(pending);
  const png = await render("latex", "1", {}, { caller: "tester" });
  assert.strictEqual(png.contentType, "image/png");
});

test("a service that is down is a 503, not a crash", async () => {
  service.kill();
  await new Promise((resolve) => service.once("exit", resolve));
  await assert.rejects(
    render("latex", "1", {}, { caller: "tester" }),
    (err) => err instanceof RenderError && err.status === 503,
  );
});
