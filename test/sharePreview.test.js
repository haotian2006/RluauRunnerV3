const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const zlib = require("node:zlib");

process.env.SHARE_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "share-preview-test-"));
process.env.DAILY_ACTIVITY_FILE = path.join(process.env.SHARE_DIR, "daily-activity.json");
process.env.ENABLE_WEB = "true";
process.env.ENABLE_DISCORD = "false";

const express = require("express");
const { putShare } = require("../src/shareStore");
const { buildSvg, describe: describeState, highlightLines } = require("../src/sharePreview");
const { registerSharePreviewRoutes } = require("../src/http/routes/sharePreview");

// The playground's share format: deflate-raw JSON, base64url.
const encode = obj => zlib.deflateRawSync(Buffer.from(JSON.stringify(obj))).toString("base64url");
const DISCORD = "Mozilla/5.0 (compatible; Discordbot/2.0; +https://discordapp.com)";
const BROWSER = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/130.0 Safari/537.36";

test("the preview shows main.luau even when another file is open", () => {
  const info = describeState({ files: [{ name: "main.luau", code: "print(1)" }, { name: "lib", code: "x" }], active: "lib" });
  assert.strictEqual(info.active.name, "main.luau");
});

test("long lines shrink the text before they are cut", () => {
  const short = buildSvg({ active: { code: "print(1)" } });
  const long = buildSvg({ active: { code: "local x = " + "1, ".repeat(30) } });
  const size = svg => Number(svg.match(/font-size="(\d+)" xml:space/)[1]);
  assert.strictEqual(size(short), 30);
  assert.ok(size(long) < 30 && size(long) >= 20);
  const huge = buildSvg({ active: { code: "x".repeat(500) } });
  assert.ok(huge.includes("…"), "a line too long even at the smallest size is cut");
  assert.ok(!buildSvg({ active: { code: "a<b & 'c'" } }).includes("a<b"), "code is escaped");
});

test("routes: embed tags for crawlers, redirect for people, images for both", async () => {
  const app = express();
  registerSharePreviewRoutes(app);
  const server = app.listen(0);
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const { id } = putShare(encode({ files: [{ name: "main.luau", code: "print('hi')" }] }));
    const page = await fetch(`${base}/s/${id}`, { headers: { "User-Agent": DISCORD } });
    const html = await page.text();
    assert.strictEqual(page.status, 200);
    assert.match(html, /og:title" content="Luwa, a Luau runner Discord bot"/);
    assert.match(html, /og:description" content="Run Luau in the browser with Roblox APIs."/);
    assert.ok(html.includes(`og:image" content="https://s.rluwa.com/${id}.png"`));
    assert.ok(html.includes('twitter:card" content="summary_large_image"'));

    // Discord's own app and in-app browser mention "discord" but are people clicking the link.
    const app = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 discord/1.0.9175 Chrome/128.0 Electron/32.2.7 Safari/537.36";
    assert.strictEqual((await fetch(`${base}/s/${id}`, { headers: { "User-Agent": app }, redirect: "manual" })).status, 302);
    const person = await fetch(`${base}/s/${id}`, { headers: { "User-Agent": BROWSER }, redirect: "manual" });
    assert.strictEqual(person.status, 302);
    assert.strictEqual(person.headers.get("location"), `https://rluwa.com/playground/?s=${id}`);

    const image = await fetch(`${base}/s/${id}.png`);
    assert.strictEqual(image.status, 200);
    assert.strictEqual(image.headers.get("content-type"), "image/png");
    const bytes = Buffer.from(await image.arrayBuffer());
    assert.strictEqual(bytes.subarray(1, 4).toString(), "PNG");

    const unknown = await fetch(`${base}/s/0123456789abcdef0123.png`);
    assert.strictEqual(unknown.status, 200, "unknown links get the not-found card");
    const gone = await fetch(`${base}/s/0123456789abcdef0123`, { headers: { "User-Agent": DISCORD } });
    assert.ok(gone.ok);
    assert.ok((await gone.text()).includes('theme-color" content="#ff6b6b"'), "a dead link's embed bar is red");
    assert.ok(html.includes('theme-color" content="#0277bd"'), "a live link's embed bar is blue");

    // A mistyped id under /s/ is treated like an unknown link, not Express's "Cannot GET".
    const typo = await fetch(`${base}/s/f4f923357ba2a75ca16q`, { headers: { "User-Agent": BROWSER }, redirect: "manual" });
    assert.strictEqual(typo.status, 302);
    assert.strictEqual(typo.headers.get("location"), "https://rluwa.com/playground/?s=f4f923357ba2a75ca16q");
    const typoEmbed = await (await fetch(`${base}/s/f4f923357ba2a75ca16q`, { headers: { "User-Agent": DISCORD } })).text();
    assert.ok(typoEmbed.includes('theme-color" content="#ff6b6b"'), "a mistyped link's embed is red");
    assert.strictEqual((await fetch(`${base}/s/invalid.png`)).headers.get("content-type"), "image/png");
    // Other hosts' paths outside /s/ are left alone.
    assert.strictEqual((await fetch(`${base}/${id}`)).status, 404);
    // fetch drops a custom Host header, so ask with http.request.
    const status = await new Promise((resolve, reject) => {
      require("node:http").get(`${base}/${id}`, { headers: { Host: "s.rluwa.com", "User-Agent": BROWSER } }, res => {
        res.resume();
        resolve(res.statusCode);
      }).on("error", reject);
    });
    assert.strictEqual(status, 302);
  } finally {
    server.close();
  }
});

test("interpolated strings color their {expr} parts as code", () => {
  const [tokens] = highlightLines(["print(`hi {name} -- {#t}` .. `{`in {x}`}`) @native"]);
  const kinds = tokens.map(t => `${t.kind}:${t.text}`);
  assert.deepStrictEqual(kinds, [
    "builtin:print", "text:(", "string:`", "string:hi ", "interp:{", "text:name", "interp:}",
    "string: -- ", "interp:{", "text:#", "text:t", "interp:}", "string:`", "text: ", "text:.", "text:.", "text: ",
    "string:`", "interp:{", "string:`", "string:in ", "interp:{", "text:x", "interp:}", "string:`", "interp:}", "string:`",
    "text:)", "text: ", "attr:@native",
  ]);
  const [escaped] = highlightLines(["`a \\{b\\} c`"]);
  assert.ok(escaped.every(t => t.kind === "string"), "escaped braces stay text");
});
