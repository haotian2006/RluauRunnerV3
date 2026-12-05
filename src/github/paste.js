const { ImportError, MAX_FILE_BYTES, FETCH_TIMEOUT_MS } = require("./common");

const GIST_ID = /^[0-9a-f]{20,40}$/i;
const REVISION = /^[0-9a-f]{40}$/i;
const PASTE_ID = /^[A-Za-z0-9]{4,16}$/;
const USER = /^[A-Za-z0-9-]{1,39}$/;

function parseUrl(raw) {
  try {
    return new URL(String(raw).trim());
  } catch {
    return null;
  }
}

// gist.github.com/[<user>/]<id>[/<rev>] or gist.githubusercontent.com/<user>/<id>/raw[/<rev>]/<file>
function parseGistTarget(raw) {
  const url = parseUrl(raw);
  if (!url) return null;
  const host = url.hostname.toLowerCase();
  if (host !== "gist.github.com" && host !== "gist.githubusercontent.com") return null;
  const segs = url.pathname.split("/").filter(Boolean);
  if (segs[0] && !GIST_ID.test(segs[0]) && USER.test(segs[0])) segs.shift();
  const [id, ...rest] = segs;
  if (!GIST_ID.test(id ?? "")) throw new ImportError("expected gist.github.com/<user>/<gist id>", 400);
  let rev = "HEAD";
  let file = null;
  if (host === "gist.githubusercontent.com") {
    if (rest[0] !== "raw" || rest.length < 2) throw new ImportError("expected gist.githubusercontent.com/<user>/<id>/raw/<file>", 400);
    if (rest.length > 2 && REVISION.test(rest[1])) rev = rest[1].toLowerCase();
    try {
      file = decodeURIComponent(rest.at(-1));
    } catch {
      throw new ImportError("not a valid URL", 400);
    }
  } else if (rest.length > 0) {
    if (!REVISION.test(rest[0]) || rest.length > 1) throw new ImportError("expected gist.github.com/<user>/<gist id>[/<revision>]", 400);
    rev = rest[0].toLowerCase();
  }
  return { mode: "gist", id: id.toLowerCase(), rev, file };
}

function parsePastebinTarget(raw) {
  const url = parseUrl(raw);
  if (!url || !/^(www\.)?pastebin\.com$/i.test(url.hostname)) return null;
  const segs = url.pathname.split("/").filter(Boolean);
  const id = segs.length === 2 && (segs[0] === "raw" || segs[0] === "dl") ? segs[1] : segs.length === 1 ? segs[0] : null;
  if (!PASTE_ID.test(id ?? "")) throw new ImportError("expected pastebin.com/<paste id>", 400);
  return { mode: "pastebin", id };
}

function gistConfig(files, target) {
  if (target.file) {
    if (!files.has(target.file)) throw new ImportError(`"${target.file}" not found in the gist`, 404);
    return { mode: "path", path: target.file, name: target.file };
  }
  if (files.has("default.project.json")) return { mode: "repo", name: "Gist" };
  if (files.size === 0) throw new ImportError("the gist has no files Rojo can sync");
  if (files.size === 1) {
    const [only] = files.keys();
    return { mode: "path", path: only, name: only };
  }
  return null;
}

async function buildGist(target, { readArchive, limitedBody, runBuild }) {
  const res = await fetch(`https://codeload.github.com/gist/${target.id}/tar.gz/${target.rev}`, {
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (res.status === 404) {
    res.body?.cancel().catch(() => {});
    throw new ImportError(target.rev === "HEAD" ? "gist not found (or it's secret and the link is wrong)" : "gist revision not found", 404);
  }
  if (!res.ok) {
    res.body?.cancel().catch(() => {});
    throw new ImportError(`GitHub returned ${res.status}`, 502);
  }
  const files = await readArchive(limitedBody(res, MAX_FILE_BYTES * 4));
  const config = gistConfig(files, target);
  if (config) return runBuild(config, files);
  // One folder, so an init.luau makes it a ModuleScript.
  const nested = new Map([...files].map(([path, data]) => [`Gist/${path}`, data]));
  return runBuild({ mode: "path", path: "Gist", name: "Gist" }, nested);
}

async function buildPastebin(target, { runBuild }) {
  const res = await fetch(`https://pastebin.com/raw/${target.id}`, {
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    redirect: "error",
  });
  if (res.status === 404) throw new ImportError("paste not found (or it's private)", 404);
  if (!res.ok) throw new ImportError(`Pastebin returned ${res.status}`, 502);
  if (!/^text\/plain\b/i.test(res.headers.get("content-type") ?? "")) {
    throw new ImportError("Pastebin didn't return the paste's text", 502);
  }
  const body = Buffer.from(await res.arrayBuffer());
  if (body.length > MAX_FILE_BYTES) throw new ImportError(`the paste is larger than ${MAX_FILE_BYTES / 1024 / 1024}MB`, 413);
  const file = `${target.id}.luau`;
  return runBuild({ mode: "path", path: file, name: target.id }, new Map([[file, body]]));
}

module.exports = { parseGistTarget, parsePastebinTarget, buildGist, buildPastebin };
