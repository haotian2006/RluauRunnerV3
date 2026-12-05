// Nothing here may make resvg load a file or a URL, repeat content, or run anything in a browser.

class SvgError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const MAX_ELEMENTS = 20000;
const MAX_PNG_ELEMENTS = 8000;
const MAX_TEXT = 200000;
const MAX_INPUT_SVG = 4 * 1024 * 1024;

// No tspan: neither renderer uses it, and deep nesting overflows resvg's stack.
const ELEMENTS = new Set(["svg", "g", "path", "rect", "line", "polygon", "polyline", "ellipse", "circle", "text"]);
const UNWRAP = new Set(["a", "mjx-container"]);

const NUMBER = /^[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?$/;
const NUMBER_LIST = /^[-+0-9.eE,\s]{0,100000}$/;
const PATH_DATA = /^[MmLlHhVvCcSsQqTtAaZz0-9eE.,\-+\s]{0,200000}$/;
const TRANSFORM = /^(\s*(matrix|translate|scale|rotate|skewX|skewY)\s*\([-+0-9.eE,\s]{0,200}\)\s*,?)*\s*$/;
const PAINT = /^(none|currentColor|#[0-9a-fA-F]{3,8}|[a-zA-Z]{1,20}|rgba?\([0-9.,%\s]{1,60}\))$/;
const KEYWORD = /^[a-zA-Z-]{1,20}$/;
const FONT = /^[A-Za-z0-9 ,-]{1,100}$/;

const ATTRIBUTES = {
  d: PATH_DATA,
  points: NUMBER_LIST,
  transform: TRANSFORM,
  viewBox: NUMBER_LIST,
  overflow: KEYWORD,
  x: NUMBER, y: NUMBER, x1: NUMBER, y1: NUMBER, x2: NUMBER, y2: NUMBER,
  width: NUMBER, height: NUMBER, rx: NUMBER, ry: NUMBER, r: NUMBER, cx: NUMBER, cy: NUMBER,
  fill: PAINT, stroke: PAINT,
  "stroke-width": NUMBER, "stroke-miterlimit": NUMBER, "stroke-dasharray": NUMBER_LIST,
  "fill-opacity": NUMBER, "stroke-opacity": NUMBER, opacity: NUMBER,
  "stroke-linecap": KEYWORD, "stroke-linejoin": KEYWORD,
  "font-size": NUMBER, "font-weight": KEYWORD, "font-style": KEYWORD, "font-family": FONT,
  "text-anchor": KEYWORD,
};

function escape(text) {
  return String(text).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

// MathJax's own serializer doesn't escape attribute values, so its tree is walked directly.
function fromMathJax(node) {
  if (node.kind === "#text") return String(node.value ?? "");
  if (typeof node.kind !== "string" || node.kind.startsWith("#")) return null;
  return {
    name: node.kind.toLowerCase(),
    attrs: { ...(node.attributes || {}) },
    children: (node.children || []).map(fromMathJax).filter((child) => child !== null),
  };
}

function decodeEntities(text) {
  return text.replace(/&(#x[0-9a-fA-F]{1,6}|#[0-9]{1,7}|amp|lt|gt|quot|apos);/g, (_, entity) => {
    if (entity[0] === "#") {
      const code = entity[1] === "x" ? parseInt(entity.slice(2), 16) : parseInt(entity.slice(1), 10);
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "";
    }
    return { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" }[entity];
  });
}

// Strict: markup it doesn't recognise is an error.
function fromGraphviz(text) {
  if (text.length > MAX_INPUT_SVG) throw new SvgError(413, "the graph is too big to draw");
  const root = { name: "#root", attrs: {}, children: [] };
  const stack = [root];
  const token = /<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!DOCTYPE[^>]*>|<\/([A-Za-z][\w:.-]*)\s*>|<([A-Za-z][\w:.-]*)((?:\s+[A-Za-z_:][\w:.-]*\s*=\s*"[^"<]*")*)\s*(\/?)>|([^<]+)/y;
  const attribute = /([A-Za-z_:][\w:.-]*)\s*=\s*"([^"<]*)"/g;
  let pos = 0;
  while (pos < text.length) {
    token.lastIndex = pos;
    const m = token.exec(text);
    if (!m) throw new SvgError(500, "the graph renderer returned unreadable output");
    pos = token.lastIndex;
    if (m[1]) {
      while (stack.length > 1 && stack.pop().name !== m[1].toLowerCase());
    } else if (m[2]) {
      const node = { name: m[2].toLowerCase(), attrs: {}, children: [] };
      for (const a of m[3].matchAll(attribute)) node.attrs[a[1]] = decodeEntities(a[2]);
      stack.at(-1).children.push(node);
      if (!m[4]) stack.push(node);
    } else if (m[5] !== undefined) {
      stack.at(-1).children.push(decodeEntities(m[5]));
    }
  }
  const svg = root.children.find((child) => typeof child === "object" && child.name === "svg");
  if (!svg) throw new SvgError(500, "the graph renderer returned no image");
  return svg;
}

function serialize(node, ctx) {
  if (typeof node === "string") {
    ctx.text += node.length;
    if (ctx.text > MAX_TEXT) throw new SvgError(413, "the image has too much text");
    return escape(node);
  }
  if (UNWRAP.has(node.name)) return node.children.map((child) => serialize(child, ctx)).join("");
  if (!ELEMENTS.has(node.name)) return "";
  ctx.elements += 1;
  if (ctx.elements > ctx.maxElements) throw new SvgError(413, "the image is too complex to draw");
  let attrs = "";
  for (const [name, raw] of Object.entries(node.attrs)) {
    const check = Object.hasOwn(ATTRIBUTES, name) ? ATTRIBUTES[name] : null;
    if (!check) continue;
    let value = String(raw).trim();
    if (name === "fill" || name === "stroke") value = ctx.recolor(value);
    if (!check.test(value)) continue;
    if (name === "stroke-width" && Math.abs(Number(value)) > ctx.maxStroke) value = String(ctx.maxStroke);
    attrs += ` ${name}="${escape(value)}"`;
  }
  const children = node.name === "text" ? node.children.filter((child) => typeof child === "string") : node.children;
  return `<${node.name}${attrs}>${children.map((child) => serialize(child, ctx)).join("")}</${node.name}>`;
}

function parseLength(value, unitScale) {
  const m = String(value ?? "").trim().match(/^([0-9.]+)\s*(ex|pt|px)?$/);
  if (!m) throw new SvgError(500, "the renderer returned an image with no size");
  return parseFloat(m[1]) * (unitScale[m[2] || "px"] ?? 1);
}

function parseViewBox(value) {
  const parts = String(value ?? "").trim().split(/[\s,]+/).map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isFinite(n)) || parts[2] <= 0 || parts[3] <= 0) {
    throw new SvgError(500, "the renderer returned an image with no viewBox");
  }
  return parts;
}

// MathJax styles array rules and frames with its browser CSS, which resvg doesn't have.
function styleMathJaxRules(node, ink) {
  if (typeof node === "string") return;
  if ((node.name === "line" && node.attrs["data-line"] !== undefined) || (node.name === "rect" && node.attrs["data-frame"] !== undefined)) {
    const cls = String(node.attrs.class || "");
    Object.assign(node.attrs, { fill: "none", stroke: ink, "stroke-width": "70" });
    if (cls.includes("mjx-dashed")) node.attrs["stroke-dasharray"] = "140";
    if (cls.includes("mjx-dotted")) Object.assign(node.attrs, { "stroke-linecap": "round", "stroke-dasharray": "0,140" });
  }
  for (const child of node.children) styleMathJaxRules(child, ink);
}

function composeSvg(job, source) {
  let svg;
  let width;
  let height;
  let recolor;
  if (job.format === "latex") {
    const container = fromMathJax(source);
    svg = container?.name === "svg" ? container : container?.children.find((child) => typeof child === "object" && child.name === "svg");
    if (!svg) throw new SvgError(500, "the LaTeX renderer returned no image");
    // MathJax sizes in ex; a 100% width (\tag) falls back to the viewBox, in thousandths of an em.
    const ex = job.size / 2;
    width = String(svg.attrs.width).endsWith("%")
      ? (parseViewBox(svg.attrs.viewBox)[2] / 1000) * job.size
      : parseLength(svg.attrs.width, { ex });
    height = parseLength(svg.attrs.height, { ex });
    styleMathJaxRules(svg, job.color);
    recolor = (value) => (value === "currentColor" ? job.color : value);
  } else {
    svg = fromGraphviz(source);
    // Graphviz sizes in pt; size 32 is its natural size.
    const scale = job.size / 32;
    width = parseLength(svg.attrs.width, { pt: (4 / 3) * scale, px: scale });
    height = parseLength(svg.attrs.height, { pt: (4 / 3) * scale, px: scale });
    // Graphviz's page fill is the first polygon of the graph group, after any <title>.
    const graph = svg.children.find((child) => typeof child === "object" && child.name === "g");
    const first = graph ? graph.children.findIndex((child) => typeof child === "object" && child.name === "polygon") : -1;
    const before = first >= 0 ? graph.children.slice(0, first).filter((child) => typeof child === "object") : [];
    if (first >= 0 && graph.children[first].attrs.stroke === "none" && before.every((child) => child.name === "title")) {
      graph.children.splice(first, 1);
    }
    recolor = job.color === "#000000" ? (value) => value : (value) => (value === "black" || value === "#000000" ? job.color : value);
  }
  if (!(width > 0) || !(height > 0)) throw new SvgError(500, "the renderer returned an empty image");
  const viewBox = parseViewBox(svg.attrs.viewBox);
  const ctx = {
    recolor,
    maxStroke: Math.max(1, Math.hypot(viewBox[2], viewBox[3])),
    maxElements: job.type === "png" ? MAX_PNG_ELEMENTS : MAX_ELEMENTS,
    elements: 0,
    text: 0,
  };
  const inner = svg.children.map((child) => serialize(child, ctx)).join("");
  const pad = job.padding;
  const outerW = width + pad * 2;
  const outerH = height + pad * 2;
  const fill = job.background === "transparent" ? "" : `<rect width="${outerW.toFixed(2)}" height="${outerH.toFixed(2)}" fill="${escape(job.background)}"/>`;
  return {
    svg:
      `<svg xmlns="http://www.w3.org/2000/svg" width="${outerW.toFixed(2)}" height="${outerH.toFixed(2)}" viewBox="0 0 ${outerW.toFixed(2)} ${outerH.toFixed(2)}" fill="${escape(job.color)}">` +
      fill +
      `<svg x="${pad}" y="${pad}" width="${width.toFixed(2)}" height="${height.toFixed(2)}" viewBox="${viewBox.join(" ")}" overflow="visible">${inner}</svg></svg>`,
    width: outerW,
    height: outerH,
    elements: ctx.elements,
  };
}

module.exports = { MAX_ELEMENTS, SvgError, composeSvg, escape, fromGraphviz, serialize };
