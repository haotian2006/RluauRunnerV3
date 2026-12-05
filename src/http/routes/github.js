const { ImportError, importModel, importTree } = require("../../github/import");
const { parseRobloxTarget } = require("../../github/roblox");
const { parsePastebinTarget } = require("../../github/paste");
const { logBot } = require("../../log");
const { limiterKey } = require("../../origin");
const { checkToolRate } = require("../../web/rateLimit");
const { requireSecret } = require("../middleware");

// Public Roblox imports are cache misses on the bot's Open Cloud key, so keep them few.
const BOT_IMPORT_RATE_LIMIT = 20;

function registerGithubRoutes(app) {
  // Worker-only, like /asset: the bot does the downloading and building for io.import.
  app.get("/github", requireSecret, async (req, res) => {
    const url = req.query.url;
    if (typeof url !== "string" || url.length > 2048) {
      return res.status(400).json({ message: "Missing url" });
    }
    try {
      const bytes = await importModel(url);
      res.setHeader("Content-Type", "application/octet-stream");
      res.send(bytes);
    } catch (err) {
      if (err instanceof ImportError) {
        return res.status(err.status).json({ message: err.message });
      }
      logBot("GitHub Import", `${url} failed: ${err.message}`);
      res.status(502).json({ message: "GitHub download failed" });
    }
  });

  // The playground builds the other imports itself but can't hold the Open Cloud key or read
  // Pastebin cross-origin. ?format=tree gives its JSON nodes, anything else the .rbxm.
  const botImport = (kind, parse, spec, fileName) => async (req, res) => {
    let target;
    try {
      target = parse(spec(req.params.id));
    } catch (err) {
      if (!(err instanceof ImportError)) throw err;
      return res.status(err.status).json({ message: err.message });
    }
    if (!target) return res.status(400).json({ message: "Invalid id" });
    if (!checkToolRate(limiterKey(req), `${kind}Import`, BOT_IMPORT_RATE_LIMIT)) {
      return res.status(429).json({ message: `Rate limit: max ${BOT_IMPORT_RATE_LIMIT} ${kind} imports/min` });
    }
    const tree = req.query.format === "tree";
    try {
      const bytes = await (tree ? importTree : importModel)(spec(target.id));
      res.setHeader("X-Content-Type-Options", "nosniff");
      if (tree) {
        res.setHeader("Content-Type", "application/json");
      } else {
        res.setHeader("Content-Type", "application/octet-stream");
        res.setHeader("Content-Disposition", `attachment; filename="${fileName(target.id)}.rbxm"`);
      }
      res.send(bytes);
    } catch (err) {
      if (err instanceof ImportError) {
        return res.status(err.status).json({ message: err.message });
      }
      logBot(`${kind} import`, `${target.id} failed: ${err.message}`);
      res.status(502).json({ message: "Download failed" });
    }
  };

  app.get("/import/roblox/:id", botImport("roblox", parseRobloxTarget, (id) => id, (id) => `Asset${id}`));
  app.get(
    "/import/pastebin/:id",
    botImport("pastebin", parsePastebinTarget, (id) => `https://pastebin.com/${id}`, (id) => id),
  );
}

module.exports = { registerGithubRoutes };
