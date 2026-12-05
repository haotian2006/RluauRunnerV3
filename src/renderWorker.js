const fs = require("fs");
const path = require("path");

const { SvgError, composeSvg } = require("./renderSvg");

const MAX_SIDE = 2048;
// WebAssembly memory never shrinks, so a big job asks for a fresh process afterwards.
const RECYCLE_SVG_BYTES = 1024 * 1024;
const RECYCLE_RSS_BYTES = 350 * 1024 * 1024;
const bloated = () => process.memoryUsage().rss > RECYCLE_RSS_BYTES;

let mathjax = null;
let graphviz = null;
let resvg = null;
try {
  resvg = require("@resvg/resvg-js");
} catch {}

function loadMathJax() {
  if (mathjax) return mathjax;
  const { mathjax: mj } = require("mathjax-full/js/mathjax.js");
  const { TeX } = require("mathjax-full/js/input/tex.js");
  const { SVG } = require("mathjax-full/js/output/svg.js");
  const { liteAdaptor } = require("mathjax-full/js/adaptors/liteAdaptor.js");
  const { RegisterHTMLHandler } = require("mathjax-full/js/handlers/html.js");
  const { AllPackages } = require("mathjax-full/js/input/tex/AllPackages.js");
  RegisterHTMLHandler(liteAdaptor());
  // require/autoload load code at run time; noundefined/noerrors draw errors instead of
  // throwing; html and action only add markup we strip.
  const skip = new Set(["require", "autoload", "noundefined", "noerrors", "html", "action"]);
  mathjax = { mj, TeX, SVG, packages: AllPackages.filter((name) => !skip.has(name)) };
  return mathjax;
}

// Fresh per job so one caller's \def or \label can't reach another's formula.
function latexNode(source, display) {
  const { mj, TeX, SVG, packages } = loadMathJax();
  const input = new TeX({
    packages,
    formatError: (_, err) => {
      throw err;
    },
  });
  const doc = mj.document("", { InputJax: input, OutputJax: new SVG({ fontCache: "none" }) });
  return doc.convert(source, { display, em: 16, ex: 8, containerWidth: 1280 });
}

async function dotSvg(source, engine) {
  if (!graphviz) {
    const { Graphviz } = require("@hpcc-js/wasm-graphviz");
    graphviz = await Graphviz.load();
  }
  return graphviz.layout(source, "svg", engine);
}

const FONT_DIR = "/usr/share/fonts/truetype/dejavu";
const FONT_FILES = (() => {
  try {
    return fs.readdirSync(FONT_DIR).filter((file) => file.endsWith(".ttf")).map((file) => path.join(FONT_DIR, file));
  } catch {
    return [];
  }
})();
const FONT_OPTIONS = FONT_FILES.length
  ? {
    loadSystemFonts: false,
    fontFiles: FONT_FILES,
    defaultFontFamily: "DejaVu Sans",
    sansSerifFamily: "DejaVu Sans",
    serifFamily: "DejaVu Serif",
    monospaceFamily: "DejaVu Sans Mono",
  }
  : { loadSystemFonts: true };

function rasterize(composed) {
  if (!resvg) throw new SvgError(503, "PNG output isn't available on this server; ask for type svg");
  const longest = Math.max(composed.width, composed.height);
  const scale = longest > MAX_SIDE ? MAX_SIDE / longest : 1;
  const fitTo = composed.width >= composed.height
    ? { mode: "width", value: Math.max(1, Math.round(composed.width * scale)) }
    : { mode: "height", value: Math.max(1, Math.round(composed.height * scale)) };
  return new resvg.Resvg(composed.svg, { fitTo, font: FONT_OPTIONS, background: "rgba(0,0,0,0)" }).render().asPng();
}

async function run(job) {
  let source;
  let recycle = false;
  if (job.format === "latex") {
    source = latexNode(job.source, job.display);
  } else {
    source = await dotSvg(job.source, job.engine);
    recycle = source.length > RECYCLE_SVG_BYTES;
  }
  const composed = composeSvg(job, source);
  const body = job.type === "svg" ? Buffer.from(composed.svg, "utf8") : rasterize(composed);
  return {
    body,
    contentType: job.type === "svg" ? "image/svg+xml" : "image/png",
    width: composed.width,
    height: composed.height,
    recycle: recycle || bloated(),
  };
}

// Warm up before ready so a job's deadline doesn't include start-up.
(async () => {
  try {
    latexNode("x", false);
    await dotSvg("digraph{a}", "dot");
  } catch {}
  process.send({ ready: true });
})();

process.on("message", async (job) => {
  try {
    const result = await run(job);
    process.send({ id: job.id, ...result, body: new Uint8Array(result.body) });
  } catch (err) {
    const status = err instanceof SvgError ? err.status : 400;
    // A JavaScript error from inside a library only says where it broke.
    const internal = err instanceof TypeError || err instanceof RangeError || err instanceof ReferenceError;
    const message = internal
      ? `couldn't read this ${job.format === "latex" ? "formula" : "graph"}`
      : String(err?.message || err).replace(/\s+/g, " ").trim().slice(0, 300);
    // A failed graph may have grown WebAssembly memory as much as a big one.
    process.send({ id: job.id, status, error: message || "render failed", recycle: bloated() });
  }
});
process.on("disconnect", () => process.exit(0));
