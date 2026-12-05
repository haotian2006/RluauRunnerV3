const test = require("node:test");
const assert = require("node:assert/strict");

const { getRunSourcesFromContextMenu } = require("../src/discord/attachments");
const { buildModuleRun, moduleHeader } = require("../src/discord/modules");

const fence = (code) => "```lua\n" + code + "\n```";
const message = (...blocks) => ({
  targetMessage: { content: blocks.map(fence).join("\n"), attachments: { first: () => undefined } },
});

test("module headers accept spacing, capitals and a file extension", () => {
  assert.equal(moduleHeader("--module: example\nreturn 1"), "example");
  assert.equal(moduleHeader("-- Module:example.luau"), "example");
  assert.equal(moduleHeader("--  MODULE :  my-lib_2.lua  "), "my-lib_2");
  assert.equal(moduleHeader("-- just a comment\n--module: late"), null, "only the first line counts");
  assert.equal(moduleHeader("-- Module: helper functions"), null, "an invalid name is a plain comment");
});

test("named blocks become modules and the rest stay main", async () => {
  const sources = await getRunSourcesFromContextMenu(message(
    'local mod = require("example")',
    "--module: example\nreturn { x = 1 }",
    "print(mod.x)",
  ));
  assert.equal(sources.code, 'local mod = require("example")\nprint(mod.x)');
  assert.deepEqual(sources.modules, [{ name: "example", code: "--module: example\nreturn { x = 1 }" }]);
});

test("--module: main keeps a block in main, and {CODE} still wraps", async () => {
  const sources = await getRunSourcesFromContextMenu(message("--module: main\nprint(1)", "do {CODE} end"));
  assert.equal(sources.code, "do --module: main\nprint(1) end");
  assert.deepEqual(sources.modules, []);
});

test("messages without modules run unchanged", async () => {
  const sources = await getRunSourcesFromContextMenu(message("print(1)", "print(2)"));
  assert.equal(buildModuleRun(sources.code, sources.modules), "print(1)\nprint(2)");
});

test("extra .luau attachments are modules named after the file", async () => {
  const files = new Map([
    ["a", { name: "main.luau", url: "x", size: 10 }],
    ["b", { name: "util.luau", url: "y", size: 10 }],
    ["c", { name: "data.json", url: "z", size: 10 }],
  ]);
  const fetchFile = require("../src/fetchFile");
  const original = fetchFile.fetchFileContent;
  const texts = { x: 'print(require("util"))', y: "return 5", z: "{}" };
  fetchFile.fetchFileContent = async (url) => texts[url];
  try {
    delete require.cache[require.resolve("../src/discord/attachments")];
    const { getRunSourcesFromContextMenu: fresh } = require("../src/discord/attachments");
    const sources = await fresh({ targetMessage: { content: "", attachments: { values: () => files.values() } } });
    assert.equal(sources.code, 'print(require("util"))');
    assert.deepEqual(sources.modules, [{ name: "util", code: "return 5" }]);
  } finally {
    fetchFile.fetchFileContent = original;
    delete require.cache[require.resolve("../src/discord/attachments")];
  }
});

test("the run carries every module after main, which keeps its line numbers", () => {
  const run = buildModuleRun("--!strict\nprint(require(\"a\"))\nprint(2)", [{ name: "a", code: "return 1" }]);
  const lines = run.split("\n");
  assert.equal(lines[0], "--!strict");
  assert.match(lines[1], /local function __playground_entry\(\.\.\.\) print\(require\("a"\)\)$/);
  assert.equal(lines[2], "print(2)");
  assert.match(run, /--\[\[@--==<< FILE: main >>==--\n\n--==<< FILE: a >>==--\nreturn 1\]\]$/);
});

test("with every block named, the first is the entry", () => {
  const run = buildModuleRun("", [{ name: "first", code: 'print(require("second"))' }, { name: "second", code: "return 2" }]);
  assert.match(run, /__playground_entry\(\.\.\.\) print\(require\("second"\)\)/);
  assert.match(run, /FILE: first >>==--\n\n--==<< FILE: second/);
});

test("extra code wraps the promoted entry, not an empty main", () => {
  const modules = [{ name: "first", code: 'print(require("second"))' }, { name: "second", code: "return 2" }];
  const run = buildModuleRun("", modules, (main) => `do ${main} end`);
  assert.match(run, /__playground_entry\(\.\.\.\) do print\(require\("second"\)\) end/);
  assert.match(run, /FILE: first >>==--\n\n--==<< FILE: second/);
});

test("duplicate module names are an error", () => {
  assert.throws(() => buildModuleRun("print(1)", [{ name: "a", code: "" }, { name: "A", code: "" }]), /Duplicate module name: A/);
});
