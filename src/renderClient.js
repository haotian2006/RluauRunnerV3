const http = require("http");

const { RenderError, render: renderHere } = require("./render");

const SOCKET = process.env.RENDER_SOCKET || "";
const REQUEST_TIMEOUT_MS = 30000;
const MAX_RESPONSE = 32 * 1024 * 1024;

function renderViaService(format, source, options, { signal, ...who } = {}) {
  return new Promise((resolve, reject) => {
    const body = JSON.stringify({ format, source, options, who });
    const req = http.request(
      {
        socketPath: SOCKET,
        path: "/render",
        method: "POST",
        headers: { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(body) },
        timeout: REQUEST_TIMEOUT_MS,
      },
      (res) => {
        const chunks = [];
        let size = 0;
        res.on("data", (chunk) => {
          size += chunk.length;
          if (size > MAX_RESPONSE) {
            req.destroy();
            reject(new RenderError(500, "the renderer returned too much data"));
            return;
          }
          chunks.push(chunk);
        });
        res.on("end", () => {
          const data = Buffer.concat(chunks);
          if (res.statusCode === 200) {
            // The content type comes from the request, never the service.
            const type = options && options.type === "svg" ? "image/svg+xml" : "image/png";
            resolve({
              body: data,
              contentType: type,
              width: Number(res.headers["x-render-width"]) || 0,
              height: Number(res.headers["x-render-height"]) || 0,
            });
            return;
          }
          let reply = {};
          try {
            reply = JSON.parse(data.toString("utf8"));
          } catch {}
          const status = [400, 413, 429, 499, 500, 503].includes(res.statusCode) ? res.statusCode : 500;
          const err = new RenderError(status, typeof reply.error === "string" ? reply.error.slice(0, 300) : "render failed");
          if (Number.isFinite(reply.retryAfter)) err.retryAfter = Math.min(600, Math.max(1, Math.round(reply.retryAfter)));
          reject(err);
        });
      },
    );
    req.on("timeout", () => req.destroy(new RenderError(503, "the renderer didn't answer in time")));
    req.on("error", (err) => reject(err instanceof RenderError ? err : new RenderError(503, "the renderer is unavailable")));
    signal?.addEventListener?.("abort", () => req.destroy(), { once: true });
    req.end(body);
  });
}

function render(format, source, options, who) {
  return SOCKET ? renderViaService(format, source, options, who) : renderHere(format, source, options, who);
}

module.exports = { render, usesService: () => Boolean(SOCKET) };
