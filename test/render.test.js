const test = require("node:test");
const assert = require("node:assert/strict");

const { RenderError, normalize, render } = require("../src/render");
const { API_DOCS_HTML } = require("../src/http/routes/apiDocs");

const BS = "\\";

test("options get defaults and bad ones are refused", () => {
  const job = normalize("latex", "x^2", {});
  assert.equal(job.size, 32);
  assert.equal(job.color, "#000000");
  assert.equal(job.background, "transparent");
  assert.equal(job.type, "png");
  assert.throws(() => normalize("latex", "x", { size: 9999 }), /size must be a number/);
  assert.throws(() => normalize("latex", "x", { color: "red" }), /#rrggbb/);
  assert.throws(() => normalize("python", "x", {}), /format must be/);
  assert.throws(() => normalize("latex", "x".repeat(4001), {}), (err) => err instanceof RenderError && err.status === 413);
});

test("LaTeX renders to SVG in the ink colour, with no background by default", async () => {
  const image = await render("latex", `${BS}frac{1}{2}`, { type: "svg", color: "#ff0000" });
  const svg = image.body.toString();
  assert.equal(image.contentType, "image/svg+xml");
  assert.match(svg, /#ff0000/);
  assert.doesNotMatch(svg, /currentColor/);
  assert.doesNotMatch(svg, /<rect width="100%"/);
});

test("bad LaTeX comes back as its error message", async () => {
  await assert.rejects(render("latex", `${BS}frac{1}{`, { type: "svg" }), /Missing close brace/);
  await assert.rejects(render("latex", `${BS}notamacro`, { type: "svg" }), /Undefined control sequence/);
});

test("tabular becomes an array of text cells", () => {
  const job = normalize("latex", `${BS}begin{tabular}{|l|r|} a & b ${BS}${BS} ${BS}hline c & d ${BS}end{tabular}`, {});
  assert.match(job.source, /\\begin\{array\}\{\|l\|r\|\}/);
  assert.match(job.source, /\\text\{a\} & \\text\{b\}/);
  assert.match(job.source, /\\hline \\text\{c\}/);
});

test("Markdown tables keep alignment and escape HTML", () => {
  const job = normalize("table", "| A | B |\n|:-|-:|\n| <b>x</b> | 2 |", {});
  assert.equal(job.format, "dot");
  assert.match(job.source, /ALIGN="RIGHT"/);
  assert.match(job.source, /&lt;b&gt;x&lt;\/b&gt;/);
  assert.match(job.source, /<B>A<\/B>/, "the row above |---| is the header");
  assert.throws(() => normalize("table", Array.from({ length: 101 }, () => ["a"]), {}), /at most 100 rows/);
});

test("DOT renders, and white page backgrounds are dropped", async () => {
  const image = await render("dot", "digraph { a -> b }", { type: "svg" });
  const svg = image.body.toString();
  assert.match(svg, /<svg/);
  assert.doesNotMatch(svg, /<polygon fill="white" stroke="none"/);
});

test("renderer output is rebuilt from an allowlist: no injected elements, images or links", async () => {
  const probes = [
    ["latex", `${BS}unicode[Arial"/><image href="file:///etc/passwd"/><g a="]{x41}`],
    ["latex", `${BS}fcolorbox{red"/><circle r="9"/><g a="}{blue}{x}`],
    ["dot", 'digraph{a[image="/etc/passwd"]; b[href="javascript:alert(1)"]; a->b}'],
  ];
  for (const [format, source] of probes) {
    const svg = (await render(format, source, { type: "svg" })).body.toString();
    for (const bad of ["<image", "<circle", "<use", "href", "javascript:", "onload", "<a "]) {
      assert.ok(!svg.includes(bad), `${format} output contains ${bad}`);
    }
  }
  await assert.rejects(render("latex", `${BS}href{x}{y}`, { type: "svg" }), /Undefined control sequence/);
  assert.throws(() => normalize("dot", "digraph{a[peripheries=10000]}", {}), /peripheries/);
});

test("one caller's definitions don't reach the next caller", async () => {
  await render("latex", `${BS}newcommand${BS}zz{1}${BS}zz`, { type: "svg" });
  await assert.rejects(render("latex", `${BS}zz`, { type: "svg" }), /Undefined control sequence/);
  await render("latex", `x${BS}label{q}`, { type: "svg" });
  await render("latex", `y${BS}label{q}`, { type: "svg" });
});

test("table sizes are checked before parsing, and braces are fine in Markdown cells", () => {
  assert.throws(() => normalize("table", "|".repeat(30000), {}), /longer than/);
  assert.throws(() => normalize("table", Array.from({ length: 101 }, () => ["a"]), {}), /at most 100 rows/);
  const job = normalize("table", "| f = { | 1 |\n|---|---|\n| a | b |", {});
  assert.match(job.source, /f = \{/);
  assert.match(job.source, /<B>1<\/B>/, "the { didn't swallow the next cell");
});

test("DOT size attributes can't be hidden with quotes, joins or spaces", () => {
  for (const source of [
    'digraph{a[peripheries="+500"]}',
    'digraph{a[peripheries=" 500"]}',
    'digraph{a["periph"+"eries"=500]}',
    "digraph{a[shape=polygon,sides=50000000]}",
    "digraph{a[penwidth=100000]}",
  ]) {
    assert.throws(() => normalize("dot", source, {}), /can be at most/, source);
  }
  normalize("dot", "digraph{a[peripheries=2,sides=6,penwidth=3]}", {});
});

test("\\tag formulas, named graphs and graph backgrounds render", async () => {
  assert.throws(() => normalize("latex", `x${BS}tag{1}`, {}), /isn't supported/);
  const named = (await render("dot", "digraph G { a -> b }", { type: "svg" })).body.toString();
  assert.doesNotMatch(named, /fill="white" stroke="none"/, "the page polygon goes after a <title>");
  const dark = (await render("dot", "digraph { a -> b }", { type: "svg", background: "#202020", color: "#ffffff" })).body.toString();
  assert.match(dark, /<rect[^>]*fill="#202020"/);
  assert.doesNotMatch(dark, /fill="white"/, "no white page over the background");
});

test("DOT limits see through comments and <ID> brackets, but not into quoted text", () => {
  for (const source of [
    "digraph{a[peripheries/**/=60]}",
    "digraph{a[peripheries=<60>]}",
    "digraph{a[<peripheries>=60]}",
    'digraph{a[fontsize="4e3"]}',
    'digraph{a[label="//", peripheries=60]}',
    "digraph{a[peripheries= //x\n 60]}",
  ]) {
    assert.throws(() => normalize("dot", source, {}), /can be at most/, source);
  }
});

test("tabular edge cases", () => {
  assert.throws(() => normalize("latex", `${BS}begin{tabular}{l} a} ${BS}end{tabular}`, {}), /unbalanced braces/);
  const spaced = normalize("latex", `${BS}begin{tabular}[t]{ll} a & b ${BS}${BS}[2pt] c & d ${BS}end{tabular}`, {});
  assert.doesNotMatch(spaced.source, /2pt/);
  assert.match(spaced.source, /\\begin\{array\}\{ll\}/);
  const deep = [];
  let at = deep;
  for (let i = 0; i < 100000; i++) at = at[0] = [];
  assert.throws(() => normalize("table", [[deep]], {}), (err) => err instanceof RenderError && err.status < 500);
});

test("empty options from Roblox ([]) count as none", () => {
  assert.equal(normalize("latex", "x", []).size, 32);
  assert.throws(() => normalize("latex", "x", [1]), /options must be an object/);
});

test("a JavaScript error inside MathJax comes back as a plain message", async () => {
  // A form feed before "rac{" makes MathJax 3.2.2 throw a TypeError from its parser.
  await assert.rejects(render("latex", `${String.fromCharCode(12)}rac{`, {}), (err) => {
    assert.ok(err instanceof RenderError);
    assert.equal(err.status, 400);
    assert.equal(err.message, "couldn't read this formula");
    return true;
  });
});

test("the API docs list the render endpoints", () => {
  for (const path of ["/run", "/result/:token", "/share", "/render", "/render/latex", "/render/dot", "/render/table"]) {
    assert.ok(API_DOCS_HTML.includes(path), path);
  }
});
