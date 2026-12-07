const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "snippets-"));
process.env.SNIPPET_DIR = dir;
process.env.SNIPPET_TOTAL_BYTES = "20000";

const store = require("../src/snippetStore");
const { byteCodeModalData, createByteModal, createCompileModal, createSnippetModal } = require("../src/discord/modals");
const { handleModalSubmit } = require("../src/discord/handlers/modalSubmit");

const USER = "123456789012345678";
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));

test("applySnippet wraps at {CODE} in any case, else runs first", () => {
  assert.equal(store.applySnippet("a({code})b{CODE}", "x"), "a(x)bx");
  assert.equal(store.applySnippet("local h = 1", "print(h)"), "local h = 1\nprint(h)");
  assert.equal(store.applySnippet("print(1)", ""), "print(1)");
  assert.equal(store.applySnippet("f({CODE})", "$&"), "f($&)", "replacement patterns stay literal");
});

test("save, replace, rename, delete and stats", () => {
  store.resetIndex();
  assert.deepEqual(store.saveSnippet(USER, "My Bench", "print(1)"), { name: "my-bench", replaced: false });
  assert.equal(store.saveSnippet(USER, "my-bench", "print(2)").replaced, true);
  assert.equal(store.getSnippet(USER, "MY-BENCH").code, "print(2)");

  store.saveSnippet(USER, "renamed", "print(3)", "my-bench");
  assert.equal(store.getSnippet(USER, "my-bench"), null);
  assert.deepEqual(store.listSnippets(USER).map((s) => s.name), ["renamed"]);

  store.saveSnippet(USER, "other", "print(4)");
  assert.throws(() => store.saveSnippet(USER, "renamed", "print(5)", "other"), /already have a snippet named `renamed`/);
  assert.equal(store.getSnippet(USER, "renamed").code, "print(3)", "a rename doesn't overwrite another snippet");
  store.deleteSnippet(USER, "other");

  let stats = store.snippetStoreStats();
  assert.equal(stats.users, 1);
  assert.equal(stats.snippets, 1);
  assert.equal(stats.bytes, fs.statSync(path.join(dir, `${USER}.json`)).size);

  store.resetIndex();
  assert.equal(store.snippetStoreStats().bytes, stats.bytes, "a rescan agrees");

  assert.equal(store.deleteSnippet(USER, "renamed"), true);
  assert.equal(store.deleteSnippet(USER, "renamed"), false);
  stats = store.snippetStoreStats();
  assert.deepEqual([stats.users, stats.snippets, stats.bytes], [0, 0, 0]);
});

test("limits", () => {
  assert.throws(() => store.saveSnippet(USER, "bad name!", "x"), /1-32 characters/);
  assert.throws(() => store.saveSnippet(USER, "a".repeat(33), "x"), /1-32 characters/);
  assert.throws(() => store.saveSnippet(USER, "empty", "  "), /needs some code/);
  assert.throws(() => store.saveSnippet(USER, "big", "x".repeat(store.MAX_CODE + 1)), /capped/);
  assert.deepEqual(store.listSnippets("../etc"), []);
  assert.throws(() => store.saveSnippet("../etc", "x", "x"), /Invalid user id/);

  for (let i = 0; i < store.MAX_SNIPPETS; i++) store.saveSnippet(USER, `s${i}`, "x");
  assert.throws(() => store.saveSnippet(USER, "one-more", "x"), /already have 25/);
  store.saveSnippet(USER, "s0", "y");
  for (let i = 0; i < store.MAX_SNIPPETS; i++) store.deleteSnippet(USER, `s${i}`);

  const other = "999";
  for (let i = 0; i < 4; i++) store.saveSnippet(other, `big${i}`, "x".repeat(4000));
  assert.throws(() => store.saveSnippet(other, "big4", "x".repeat(4000)), /storage is full/);
  assert.equal(store.deleteSnippet(other, "big0"), true, "deleting still works when full");
  for (let i = 1; i < 4; i++) store.deleteSnippet(other, `big${i}`);
});

function fakeInteraction(extra = {}) {
  const shown = [];
  return {
    shown,
    channelId: "1",
    targetId: "2",
    user: { id: USER, username: "u" },
    showModal: async (modal) => shown.push(modal.toJSON()),
    ...extra,
  };
}

test("modals pass discord.js validation", async () => {
  store.saveSnippet(USER, "wrap", "-- wrap\nprint({CODE})");
  const interaction = fakeInteraction();
  await createCompileModal(interaction, "print(1)", []);
  await createByteModal(interaction, "--!optimize 1\n--!native\nprint(1)");
  await createSnippetModal(interaction, { code: "print(1)" });
  await createSnippetModal(interaction, { name: "wrap", code: "x", previousName: "wrap" });

  const [compile, bytecode, save, edit] = interaction.shown;
  assert.equal(compile.components[1].component.value, "{CODE}");
  const select = compile.components[0].component;
  assert.deepEqual(select.options.map((o) => o.value), ["wrap"]);
  assert.equal(select.options[0].description, "-- wrap");
  assert.equal(bytecode.components.length, 4);
  const radios = (index) => bytecode.components[index].component.options.find((o) => o.default)?.value;
  assert.equal(radios(0), "native:x64");
  assert.equal(bytecode.components[0].component.options.length, 13);
  assert.equal(radios(1), "1");
  assert.equal(radios(2), "2", "debug defaults to 2 without a directive");
  assert.equal(save.custom_id, "snippet_modal");
  assert.equal(edit.custom_id, "snippet_modal:wrap");
  for (const key of Object.keys(byteCodeModalData)) delete byteCodeModalData[key];
  store.deleteSnippet(USER, "wrap");
});

function submit(customId, values) {
  const replies = [];
  return {
    replies,
    customId,
    user: { id: USER, username: "u" },
    fields: {
      fields: new Map(Object.entries(values)),
      getTextInputValue: (id) => values[id] ?? "",
      getStringSelectValues: (id) => values[id] ?? [],
      getCheckboxGroup: (id) => values[id] ?? [],
      getRadioGroup: (id) => values[id] ?? null,
    },
    reply: async (msg) => replies.push(msg),
    deferReply: async () => {},
    editReply: async (msg) => replies.push(msg),
  };
}

test("snippet modal saves and renames", async () => {
  let interaction = submit("snippet_modal", { name: "Bench", code: "print({CODE})" });
  await handleModalSubmit(interaction);
  assert.match(interaction.replies[0].content, /Saved snippet `bench`/);
  assert.equal(interaction.replies[0].ephemeral, true);

  interaction = submit("snippet_modal:bench", { name: "bench2", code: "x" });
  await handleModalSubmit(interaction);
  assert.match(interaction.replies[0].content, /Renamed `bench` to snippet `bench2`|Renamed `bench` to/);
  assert.equal(store.getSnippet(USER, "bench"), null);

  interaction = submit("snippet_modal", { name: "no good!", code: "x" });
  await handleModalSubmit(interaction);
  assert.match(interaction.replies[0].content, /1-32 characters/);
  store.deleteSnippet(USER, "bench2");
});

test("expired compile form says so", async () => {
  const interaction = submit("compile_modal:gone", {});
  await handleModalSubmit(interaction);
  assert.match(interaction.replies[0].content, /expired/);
});

test("compile modal reports a deleted snippet", async () => {
  byteCodeModalData.n1 = { data: {}, content: "print(1)", modules: [] };
  const interaction = submit("compile_modal:n1", { snippet: ["missing"], run_time: "15" });
  await handleModalSubmit(interaction);
  assert.match(interaction.replies[0].content, /`missing` no longer exists/);
});

async function compileWith(values, content = "print(1)") {
  const tasks = require("../src/discord/tasks");
  const original = tasks.sendCompileRequestToRoblox;
  const sent = [];
  tasks.sendCompileRequestToRoblox = async (code) => sent.push(code);
  const modulePath = require.resolve("../src/discord/handlers/modalSubmit");
  delete require.cache[modulePath];
  try {
    byteCodeModalData.n2 = { data: {}, content, modules: [] };
    await require(modulePath).handleModalSubmit(submit("compile_modal:n2", { run_time: "15", ...values }));
  } finally {
    tasks.sendCompileRequestToRoblox = original;
    delete require.cache[modulePath];
  }
  return sent[0];
}

test("additional code wraps at {code} in any case", async () => {
  assert.match(await compileWith({ additional_code: "do {code} end" }), /do print\(1\) end$/);
});

test("a picked snippet wraps plain text", async () => {
  store.saveSnippet(USER, "ask", "ask([[{CODE}]])");
  const code = await compileWith({ snippet: ["ask"], additional_code: "{CODE}" }, "hi");
  assert.match(code, /ask\(\[\[hi\]\]\)$/);
  store.deleteSnippet(USER, "ask");
});

test("users without snippets get no snippet field", async () => {
  const interaction = fakeInteraction({ user: { id: "555" } });
  await createCompileModal(interaction, "print(1)", []);
  assert.equal(interaction.shown[0].components.length, 3);
  assert.equal(interaction.shown[0].components[0].component.custom_id, "additional_code");
  const code = await compileWith({ additional_code: "{CODE}" });
  assert.match(code, /print\(1\)$/);
});

test("/snippet run fills {CODE} from the code option", async () => {
  store.saveSnippet(USER, "ask", "ask([[{CODE}]])");
  const tasks = require("../src/discord/tasks");
  const original = tasks.sendCompileRequestToRoblox;
  const sent = [];
  tasks.sendCompileRequestToRoblox = async (code) => sent.push(code);
  const modulePath = require.resolve("../src/discord/handlers/slashCommand");
  delete require.cache[modulePath];
  const run = (code) => require(modulePath).handleSlashCommand({
    commandName: "snippet",
    user: { id: USER, username: "u" },
    options: {
      getString: (name) => ({ name: "ask", action: null, code })[name] ?? null,
      getBoolean: () => null,
    },
    deferReply: async () => {},
    reply: async () => {},
  });
  try {
    await run("what is luau");
    await run(null);
  } finally {
    tasks.sendCompileRequestToRoblox = original;
    delete require.cache[modulePath];
    store.deleteSnippet(USER, "ask");
  }
  assert.deepEqual(sent, ["ask([[what is luau]])", "ask([[]])"]);
});
