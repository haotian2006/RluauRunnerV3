const test = require("node:test");
const assert = require("node:assert/strict");

const { createSseResponder } = require("../src/web/sse");

function streamForTest() {
  return {
    writableEnded: false,
    chunks: [],
    write(chunk) {
      this.chunks.push(chunk);
    },
    end() {
      this.writableEnded = true;
    },
    on(event, handler) {
      if (event === "close") this.onClose = handler;
    },
  };
}

function outputEvents(stream) {
  return stream.chunks
    .filter((chunk) => chunk.startsWith("event: output\n"))
    .map((chunk) => JSON.parse(chunk.split("\ndata: ")[1]));
}

test("web output says whether a Studio worker or a game server ran the code", async () => {
  const responder = createSseResponder();
  const stream = streamForTest();
  responder.attach(stream);

  await responder.deliver({ responseContent: "hi", isLast: false, runtime: 0, serverNum: 3, studio: true });
  assert.equal(outputEvents(stream).at(-1).studio, true);
  assert.equal(responder.snapshot().studio, true);

  await responder.deliver({ responseContent: "hi", isLast: true, runtime: 1, serverNum: 4 });
  assert.equal(outputEvents(stream).at(-1).studio, false);
  assert.equal(responder.snapshot().studio, false);
  stream.onClose(); // stops the keep-alive ping
});
