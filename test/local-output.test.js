const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");

const { PATH_TO_LUNE } = require("../src/config");
const { runLocal } = require("../src/local/run");

test(
  "Lune print formats tables like the Roblox executor",
  { skip: !fs.existsSync(PATH_TO_LUNE), timeout: 10_000 },
  async () => {
    const events = [];
    const result = await runLocal("print({ 1, 2, 3, 4 })", {
      timeoutMs: 5_000,
      onEvent(event) {
        events.push(event);
      },
    });

    assert.equal(result.ok, true);
    assert.deepEqual(events, [
      {
        t: "out",
        v: "{\n  [1] = 1,\n  [2] = 2,\n  [3] = 3,\n  [4] = 4,\n}\n ",
      },
    ]);
  },
);

test(
  "Lune formats a table passed to error",
  { skip: !fs.existsSync(PATH_TO_LUNE), timeout: 10_000 },
  async () => {
    const events = [];
    const result = await runLocal("error({ 1, 2, 3, 4 })", {
      timeoutMs: 5_000,
      onEvent(event) {
        events.push(event);
      },
    });

    assert.equal(result.scriptErrored, true);
    assert.deepEqual(events, [
      {
        t: "error",
        v: "{\n  [1] = 1,\n  [2] = 2,\n  [3] = 3,\n  [4] = 4,\n}\n",
      },
    ]);
  },
);

test(
  "Lune io.writefile and io.readfile round-trip binary data",
  { skip: !fs.existsSync(PATH_TO_LUNE), timeout: 10_000 },
  async () => {
    const events = [];
    const result = await runLocal(
      'local data = "abc\\0"\nio.writefile(data, "note.txt")\nlocal read, name = io.readfile("note.txt")\nprint(name, #read, string.byte(read, 4))',
      {
        timeoutMs: 5_000,
        onEvent(event) {
          events.push(event);
        },
      },
    );

    assert.equal(result.ok, true);
    assert.deepEqual(events[0], {
      t: "file",
      name: "note.txt",
      hex: "61626300",
    });
    assert.deepEqual(events[1], { t: "out", v: "note.txt 4 0 " });
  },
);

test(
  "Lune io.read receives binary Discord input",
  { skip: !fs.existsSync(PATH_TO_LUNE), timeout: 10_000 },
  async () => {
    const events = [];
    const result = await runLocal(
      "local data = io.read()\nprint(#data, string.byte(data, 1), string.byte(data, 3))",
      {
        timeoutMs: 5_000,
        onInputReady(sendInput) {
          sendInput(Buffer.from([0, 65, 255]));
        },
        onEvent(event) {
          events.push(event);
        },
      },
    );

    assert.equal(result.ok, true);
    assert.deepEqual(events, [{ t: "out", v: "3 0 255 " }]);
  },
);

test(
  "Lune require only returns reviewed sandbox modules",
  { skip: !fs.existsSync(PATH_TO_LUNE), timeout: 10_000 },
  async () => {
    const events = [];
    const result = await runLocal(
      'local serde = require("@lune/serde")\nprint(serde.encode("json", { safe = true }))',
      {
        timeoutMs: 5_000,
        onEvent(event) {
          events.push(event);
        },
      },
    );

    assert.equal(result.ok, true);
    assert.deepEqual(events, [{ t: "out", v: '{"safe":true} ' }]);

    const deniedEvents = [];
    const denied = await runLocal('require("@lune/fs")', {
      timeoutMs: 5_000,
      onEvent(event) {
        deniedEvents.push(event);
      },
    });
    assert.equal(denied.scriptErrored, true);
    assert.match(deniedEvents[0].v, /not enabled in this sandbox/);
    assert.match(deniedEvents[0].v, /use the io global instead/);

    const robloxEvents = [];
    const robloxResult = await runLocal(
      'local roblox = require("@lune/roblox")\nprint(type(roblox.deserializePlace), type(roblox.Instance))\nprint(roblox.getAuthCookie, roblox.studioApplicationPath, roblox.studioContentPath, roblox.studioPluginPath, roblox.studioBuiltinPluginPath)',
      {
        timeoutMs: 5_000,
        onEvent(event) {
          robloxEvents.push(event);
        },
      },
    );
    assert.equal(robloxResult.ok, true);
    assert.deepEqual(robloxEvents, [
      { t: "out", v: "function table " },
      { t: "out", v: "nil nil nil nil nil " },
    ]);
  },
);

test(
  "Lune getfenv and loadstring stay inside the sandbox",
  { skip: !fs.existsSync(PATH_TO_LUNE), timeout: 10_000 },
  async () => {
    const events = [];
    const result = await runLocal(
      'local invalid, syntaxError = loadstring("this is not valid (")\nprint(invalid == nil, type(syntaxError))\nlocal chunk, err = loadstring("return getfenv(0), require")\nassert(chunk, err)\nlocal env, nestedRequire = chunk()\nprint(env == getfenv(0), nestedRequire == require)\nlocal ok, message = pcall(nestedRequire, "@lune/fs")\nprint(ok, string.find(message, "not enabled", 1, true) ~= nil)',
      {
        timeoutMs: 5_000,
        onEvent(event) {
          events.push(event);
        },
      },
    );

    assert.equal(result.ok, true);
    assert.deepEqual(events, [
      { t: "out", v: "true string " },
      { t: "out", v: "true true " },
      { t: "out", v: "false true " },
    ]);
  },
);

test(
  "Lune stdio wraps Discord input and output",
  { skip: !fs.existsSync(PATH_TO_LUNE), timeout: 10_000 },
  async () => {
    const events = [];
    const result = await runLocal(
      'local stdio = require("@lune/stdio")\nstdio.write("hello")\nstdio.ewrite("careful")\nprint(stdio.format({ 1, 2 }))\nprint(stdio.readLine(), stdio.readToEnd())\nprint(type(stdio.color), type(stdio.style), type(stdio.prompt))',
      {
        timeoutMs: 5_000,
        onInputReady(sendInput) {
          sendInput("first");
          sendInput("second");
        },
        onEvent(event) {
          events.push(event);
        },
      },
    );

    assert.equal(result.ok, true);
    assert.deepEqual(events, [
      { t: "out", v: "hello" },
      { t: "warn", v: "careful" },
      { t: "out", v: "{\n  [1] = 1,\n  [2] = 2,\n}\n " },
      { t: "out", v: "first second " },
      { t: "out", v: "function function function " },
    ]);
  },
);

test(
  "Lune stdio.prompt falls back to typed answers",
  { skip: !fs.existsSync(PATH_TO_LUNE), timeout: 10_000 },
  async () => {
    const events = [];
    const result = await runLocal(
      'local stdio = require("@lune/stdio")\nprint(stdio.prompt("text", nil, "def"), stdio.prompt("confirm", nil, false), stdio.prompt("select", nil, { "a", "b" }))\nprint(table.concat(stdio.prompt("multiselect", nil, { "a", "b", "c" }), ","))',
      {
        timeoutMs: 5_000,
        onInputReady(sendInput) {
          for (const input of ["", "yes", "9", "2", "3, 1"]) sendInput(input);
        },
        onEvent(event) {
          if (event.t === "out" && !/^Type |^1\. /.test(event.v)) events.push(event.v);
        },
      },
    );

    assert.equal(result.ok, true);
    assert.deepEqual(events, ["def true 2 ", "1,3 "]);
  },
);

test(
  "Lune discord buttons receive typed clicks without consuming io input",
  { skip: !fs.existsSync(PATH_TO_LUNE), timeout: 10_000 },
  async () => {
    const events = [];
    let sendProtocolMessage;
    const result = await runLocal(
      'local button\nbutton = discord.button({ Label = "Run", Style = "Success" })\nbutton.Clicked:Connect(function(userId, username)\nprint(userId, username, io.read())\nbutton:Update({ Disabled = true })\ndiscord.followUpNext()\nbutton:Destroy()\nend)',
      {
        timeoutMs: 5_000,
        onInputReady(sendInput, sendMessage) {
          sendProtocolMessage = sendMessage;
          sendInput("kept input");
        },
        onEvent(event) {
          events.push(event);
          if (event.t === "button" && event.action === "create") {
            sendProtocolMessage({
              kind: "button",
              buttonId: event.buttonId,
              userId: "123",
              username: "tester",
            });
          }
        },
      },
    );

    assert.equal(result.ok, true);
    assert.equal(events[0].t, "button");
    assert.equal(events[0].action, "create");
    assert.equal(events[0].label, "Run");
    assert.equal(events[0].style, "Success");
    assert.deepEqual(events.slice(1).map((event) => event.t), [
      "out",
      "button",
      "followup",
      "button",
    ]);
    assert.equal(events[1].v, "123 tester kept input ");
    assert.equal(events[2].action, "update");
    assert.equal(events[2].disabled, true);
    assert.equal(events[4].action, "delete");
  },
);

test(
  "Lune discord buttons work on web runs",
  { skip: !fs.existsSync(PATH_TO_LUNE), timeout: 10_000 },
  async () => {
    const events = [];
    const result = await runLocal('discord.button("Yes")', {
      isWeb: true,
      timeoutMs: 5_000,
      onEvent(event) {
        events.push(event);
      },
    });

    assert.equal(result.ok, true);
    assert.equal(events[0].t, "button");
    assert.equal(events[0].action, "create");
    assert.equal(events[0].label, "Yes");
  },
);

test(
  "Lune print inside a user coroutine does not consume a resume",
  { skip: !fs.existsSync(PATH_TO_LUNE), timeout: 10_000 },
  async () => {
    const events = [];
    const result = await runLocal(
      `local co = coroutine.create(function()
	print("hey")
	coroutine.yield()
	print("sup")
end)
print(coroutine.status(co))
coroutine.resume(co)
print(coroutine.status(co))
coroutine.resume(co)
print(coroutine.status(co))
local w = coroutine.wrap(function()
	print("a")
	coroutine.yield(1)
	print("b")
	return 2
end)
print(w(), w())`,
      {
        timeoutMs: 5_000,
        onEvent(event) {
          events.push(event);
        },
      },
    );

    assert.equal(result.ok, true);
    assert.deepEqual(
      events.filter((e) => e.t === "out").map((e) => e.v.trim()),
      ["suspended", "hey", "suspended", "sup", "dead", "a", "b", "1 2"],
    );
  },
);
