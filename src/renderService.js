const http = require("http");

const { RenderError, render } = require("./render");

const MAX_BODY = 512 * 1024;

function reply(res, status, body, headers = {}) {
  res.writeHead(status, { "Content-Type": "application/json", ...headers });
  res.end(JSON.stringify(body));
}

const server = http.createServer((req, res) => {
  if (req.method !== "POST" || req.url !== "/render") return reply(res, 404, { error: "not found" });
  let size = 0;
  const chunks = [];
  req.on("data", (chunk) => {
    size += chunk.length;
    if (size > MAX_BODY) {
      reply(res, 413, { error: "request too large" });
      req.destroy();
      return;
    }
    chunks.push(chunk);
  });
  req.on("end", async () => {
    if (res.headersSent) return;
    let job;
    try {
      job = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    } catch {
      return reply(res, 400, { error: "bad request" });
    }
    const who = job?.who || {};
    const controller = new AbortController();
    res.on("close", () => {
      if (!res.writableFinished) controller.abort();
    });
    try {
      const image = await render(job.format, job.source, job.options ?? {}, {
        caller: typeof who.caller === "string" ? who.caller.slice(0, 100) : "anonymous",
        isRun: who.isRun === true,
        shared: who.shared === true,
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      res.writeHead(200, {
        "Content-Type": image.contentType,
        "X-Render-Width": String(Math.round(image.width)),
        "X-Render-Height": String(Math.round(image.height)),
      });
      res.end(image.body);
    } catch (err) {
      if (controller.signal.aborted || res.headersSent) return;
      const known = err instanceof RenderError;
      reply(res, known ? err.status : 500, {
        error: known ? err.message : "render failed",
        ...(err?.retryAfter ? { retryAfter: err.retryAfter } : {}),
      });
    }
  });
});

const listenFds = Number(process.env.LISTEN_FDS || 0);
if (listenFds >= 1 && Number(process.env.LISTEN_PID) === process.pid) {
  server.listen({ fd: 3 });
} else if (process.argv[2]) {
  server.listen(process.argv[2]);
} else {
  console.error("renderService: no socket from systemd and no path given");
  process.exit(1);
}
server.on("listening", () => console.log("renderService: listening"));
