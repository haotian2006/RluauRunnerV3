const fs = require("fs");
const zlib = require("zlib");

let Resvg = null;
let renderAsync = null;
try {
  ({ Resvg, renderAsync } = require("@resvg/resvg-js"));
} catch {
  // Optional: without it the embed page has no image.
}

const WIDTH = 900;
const PAD_X = 40;
const PAD_TOP = 32;
const MAX_FONT_SIZE = 30;
const MIN_FONT_SIZE = 20;
const CHAR_RATIO = 0.602; // DejaVu Sans Mono advance per font size
const LINE_RATIO = 1.45;
const MAX_LINES = 20;
const MAX_LINE_CHARS = 400;
// Discord fits embed images in about 400x300 and shrinks taller ones as a whole.
const MAX_HEIGHT = Math.round(WIDTH * 0.75);
const FONT_FAMILY = "DejaVu Sans Mono, Consolas, Menlo, monospace";

const COLORS = {
  background: "#1e1f24",
  text: "#d7dae0",
  gutter: "#5c6370",
  keyword: "#c678dd",
  string: "#98c379",
  number: "#d19a66",
  comment: "#7f848e",
  builtin: "#61afef",
  interp: "#56b6c2",
  attr: "#e5c07b",
  constant: "#d19a66",
  subtle: "#8b8f98",
  error: "#ff6b6b",
};

const KEYWORDS = new Set([
  "and", "break", "do", "else", "elseif", "end", "for", "function", "if", "in", "local", "not", "or",
  "repeat", "return", "then", "until", "while", "continue", "type", "export", "class", "open",
  "extends", "public", "private",
]);
const CONSTANTS = new Set(["true", "false", "nil", "self"]);
const BUILTINS = new Set([
  "print", "warn", "error", "assert", "pcall", "xpcall", "require", "typeof", "type", "tostring",
  "tonumber", "pairs", "ipairs", "next", "select", "setmetatable", "getmetatable", "rawget", "rawset",
  "rawequal", "unpack", "game", "workspace", "script", "Instance", "Vector3", "CFrame", "Color3",
  "UDim2", "Enum", "task", "math", "string", "table", "buffer", "coroutine", "debug", "os", "bit32",
  "utf8", "vector",
]);

function decodeState(state) {
  const json = zlib.inflateRawSync(Buffer.from(state, "base64url"), { maxOutputLength: 4 * 1024 * 1024 });
  return JSON.parse(json.toString("utf8"));
}

function describe(state) {
  const files = Array.isArray(state.files)
    ? state.files.filter(f => f && typeof f.name === "string" && typeof f.code === "string")
    : [];
  if (!files.length && typeof state.c === "string") files.push({ name: "main.luau", code: state.c });
  if (!files.length) return null;
  const active = files.find(f => /^main(\.luau)?$/i.test(f.name.trim())) || files[0];
  return { files, active };
}

function escapeXml(text) {
  return text.replace(/[<>&"']/g, ch => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;", "'": "&apos;" })[ch]);
}

function highlightLines(lines) {
  const out = [];
  let open = null; // { kind, close }
  for (const line of lines) {
    const tokens = [];
    const tpl = []; // interpolated strings end with their line
    let i = 0;
    const push = (kind, text) => { if (text) tokens.push({ kind, text }); };
    if (open) {
      const end = line.indexOf(open.close);
      if (end < 0) { push(open.kind, line); out.push(tokens); continue; }
      push(open.kind, line.slice(0, end + open.close.length));
      i = end + open.close.length;
      open = null;
    }
    while (i < line.length) {
      const rest = line.slice(i);
      let m;
      // Interpolated strings: `text {expr} text`. tpl holds -1 for string text, n >= 0 for an
      // expression n braces deep; nested strings push more frames.
      const top = tpl[tpl.length - 1];
      if (top === -1) {
        if (rest[0] === "`") { push("string", "`"); tpl.pop(); i += 1; continue; }
        if (rest[0] === "{") { push("interp", "{"); tpl.push(0); i += 1; continue; }
        let j = 0;
        while (j < rest.length && rest[j] !== "`" && rest[j] !== "{") j += rest[j] === "\\" ? 2 : 1;
        push("string", rest.slice(0, j)); i += j; continue;
      }
      if ((m = rest.match(/^--\[(=*)\[/))) {
        const close = `]${m[1]}]`;
        const end = rest.indexOf(close, m[0].length);
        if (end < 0) { push("comment", rest); open = { kind: "comment", close }; break; }
        push("comment", rest.slice(0, end + close.length)); i += end + close.length; continue;
      }
      if (rest.startsWith("--")) { push("comment", rest); break; }
      if ((m = rest.match(/^\[(=*)\[/))) {
        const close = `]${m[1]}]`;
        const end = rest.indexOf(close, m[0].length);
        if (end < 0) { push("string", rest); open = { kind: "string", close }; break; }
        push("string", rest.slice(0, end + close.length)); i += end + close.length; continue;
      }
      if (rest[0] === "`") { push("string", "`"); tpl.push(-1); i += 1; continue; }
      if (tpl.length && rest[0] === "}" && top === 0) { push("interp", "}"); tpl.pop(); i += 1; continue; }
      if (tpl.length && rest[0] === "{") tpl[tpl.length - 1]++;
      if (tpl.length && rest[0] === "}") tpl[tpl.length - 1]--;
      if ((m = rest.match(/^@(?:[A-Za-z_]\w*|\[)/))) { push("attr", m[0]); i += m[0].length; continue; }
      if (rest[0] === '"' || rest[0] === "'") {
        const quote = rest[0];
        let j = 1;
        while (j < rest.length && rest[j] !== quote) j += rest[j] === "\\" ? 2 : 1;
        push("string", rest.slice(0, j + 1)); i += j + 1; continue;
      }
      if ((m = rest.match(/^(0[xX][\da-fA-F_]+|0[bB][01_]+|\d[\d_]*\.?[\d_]*(?:[eE][+-]?\d+)?)/))) {
        push("number", m[0]); i += m[0].length; continue;
      }
      if ((m = rest.match(/^[A-Za-z_]\w*/))) {
        const word = m[0];
        const kind = KEYWORDS.has(word) ? "keyword" : CONSTANTS.has(word) ? "constant" : BUILTINS.has(word) ? "builtin" : "text";
        push(kind, word); i += word.length; continue;
      }
      push("text", rest[0]); i += 1;
    }
    out.push(tokens);
  }
  return out;
}

function expandTabs(tokens) {
  const out = [];
  let column = 0;
  for (const token of tokens) {
    let text = "";
    for (const ch of token.text) {
      const add = ch === "\t" ? " ".repeat(4 - (column % 4)) : ch;
      text += add;
      column += add.length;
    }
    out.push({ kind: token.kind, text });
  }
  return { tokens: out, length: column };
}

function cutLine(line, columns) {
  if (line.length <= columns) return line.tokens;
  const cut = [];
  let left = columns - 1;
  for (const token of line.tokens) {
    if (left <= 0) break;
    const text = token.text.slice(0, left);
    cut.push({ kind: token.kind, text });
    left -= text.length;
  }
  cut.push({ kind: "comment", text: "…" });
  return cut;
}

function buildSvg(info, maxLines = MAX_LINES) {
  const all = info.active.code.replace(/\r\n?/g, "\n").split("\n");
  let start = 0;
  while (start < all.length - 1 && !all[start].trim()) start++;
  let last = all.length;
  while (last > start + 1 && !all[last - 1].trim()) last--;
  all.length = last;
  // highlightLines is quadratic in line length; far more than the drawable width is kept.
  const shown = all.slice(start, start + maxLines).map(line => line.slice(0, MAX_LINE_CHARS));
  const remaining = all.length - start - shown.length;
  const expanded = highlightLines(shown).map(expandTabs);

  const digits = String(start + shown.length).length;
  const longest = Math.max(1, ...expanded.map(line => line.length));
  const usable = WIDTH - PAD_X * 2;
  const footerHeight = remaining > 0 ? 56 : 24;
  const fitting = usable / ((longest + digits + 1.5) * CHAR_RATIO);
  const fittingHeight = (MAX_HEIGHT - PAD_TOP - footerHeight) / (shown.length * LINE_RATIO);
  const fontSize = Math.max(MIN_FONT_SIZE, Math.min(MAX_FONT_SIZE, Math.floor(fitting), Math.floor(fittingHeight)));
  const charWidth = fontSize * CHAR_RATIO;
  const lineHeight = Math.round(fontSize * LINE_RATIO);
  const gutterWidth = (digits + 1.5) * charWidth;
  const columns = Math.floor((usable - gutterWidth) / charWidth);
  const lines = expanded.map(line => cutLine(line, columns));

  const height = PAD_TOP + lines.length * lineHeight + (remaining > 0 ? Math.round(fontSize * 0.75 * 2.4) : 24);
  const parts = [];
  parts.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${height}" viewBox="0 0 ${WIDTH} ${height}">`);
  parts.push(`<rect width="100%" height="100%" rx="4" fill="${COLORS.background}"/>`);
  lines.forEach((tokens, index) => {
    const y = PAD_TOP + (index + 1) * lineHeight - Math.round(lineHeight * 0.28);
    parts.push(`<text x="${PAD_X + digits * charWidth}" y="${y}" text-anchor="end" font-family="${FONT_FAMILY}" font-size="${fontSize}" fill="${COLORS.gutter}">${start + index + 1}</text>`);
    const spans = tokens.map(t => `<tspan fill="${COLORS[t.kind] || COLORS.text}">${escapeXml(t.text)}</tspan>`).join("");
    parts.push(`<text x="${PAD_X + gutterWidth}" y="${y}" font-family="${FONT_FAMILY}" font-size="${fontSize}" xml:space="preserve">${spans}</text>`);
  });
  if (remaining > 0) {
    const noteSize = Math.round(fontSize * 0.75);
    const y = PAD_TOP + lines.length * lineHeight + Math.round(noteSize * 1.6);
    parts.push(`<text x="${PAD_X + gutterWidth}" y="${y}" font-family="${FONT_FAMILY}" font-size="${noteSize}" fill="${COLORS.subtle}">+${remaining} more line${remaining === 1 ? "" : "s"}</text>`);
  }
  parts.push("</svg>");
  return parts.join("");
}

// Loading every system font costs most of a render; load only DejaVu when the box has it.
const FONT_FILES = ["/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf"].filter(file => fs.existsSync(file));
const RENDER_OPTIONS = {
  font: FONT_FILES.length
    ? { loadSystemFonts: false, fontFiles: FONT_FILES, defaultFontFamily: "DejaVu Sans Mono" }
    : { loadSystemFonts: true, defaultFontFamily: "DejaVu Sans Mono" },
  fitTo: { mode: "width", value: WIDTH },
};

// renderAsync runs on libuv's thread pool, keeping the event loop free.
async function rasterize(svg) {
  if (renderAsync) return (await renderAsync(svg, RENDER_OPTIONS)).asPng();
  return new Resvg(svg, RENDER_OPTIONS).render().asPng();
}

async function renderPreview(state, maxLines = MAX_LINES) {
  if (!Resvg) return null;
  const info = describe(decodeState(state));
  if (!info) return null;
  return rasterize(buildSvg(info, maxLines));
}

const MAX_CACHED_IMAGES = 200;
const renderTimes = [];
const MAX_RENDER_TIMES = 100;
let rendered = 0;
/** id -> Promise of PNG bytes; a share's state never changes, so neither does its image. */
const images = new Map();

function previewFor(id, state) {
  let pending = images.get(id);
  if (!pending) {
    const startedAt = Date.now();
    pending = renderPreview(state).then(png => {
      rendered++;
      if (renderTimes.length >= MAX_RENDER_TIMES) renderTimes.shift();
      renderTimes.push(Date.now() - startedAt);
      return png;
    }).catch(err => {
      images.delete(id);
      throw err;
    });
    if (images.size >= MAX_CACHED_IMAGES) images.delete(images.keys().next().value);
    images.set(id, pending);
  }
  return pending;
}

function previewStats() {
  const count = renderTimes.length;
  return {
    rendered,
    cached: images.size,
    averageMs: count ? Math.round(renderTimes.reduce((a, b) => a + b, 0) / count) : null,
    slowestMs: count ? Math.max(...renderTimes) : null,
    renderer: Boolean(Resvg),
  };
}

async function renderNotice({ title, detail }) {
  if (!Resvg) return null;
  const height = 180;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${height}" viewBox="0 0 ${WIDTH} ${height}">`
    + `<rect width="100%" height="100%" rx="4" fill="${COLORS.background}"/>`
    + `<text x="${PAD_X}" y="84" font-family="${FONT_FAMILY}" font-size="${MAX_FONT_SIZE}" fill="${COLORS.comment}">-- ${escapeXml(detail)}</text>`
    + `<text x="${PAD_X}" y="128" font-family="${FONT_FAMILY}" font-size="${MAX_FONT_SIZE}" fill="${COLORS.text}">`
    + `<tspan fill="${COLORS.builtin}">print</tspan>(<tspan fill="${COLORS.error}">"${escapeXml(title)}"</tspan>)</text>`
    + `</svg>`;
  return rasterize(svg);
}

// Same title and description as the playground page itself.
const EMBED_TITLE = "Luwa, a Luau runner Discord bot";
const EMBED_DESCRIPTION = "Run Luau in the browser with Roblox APIs.";

module.exports = { EMBED_DESCRIPTION, EMBED_TITLE, buildSvg, decodeState, describe, highlightLines, previewFor, previewStats, renderNotice, renderPreview };
