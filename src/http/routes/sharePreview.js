const { ENABLE_WEB } = require("../../config");
const { logBot } = require("../../log");
const { record } = require("../../metrics");
const { countView } = require("../../pageViews");
const { getShare } = require("../../shareStore");
const { EMBED_DESCRIPTION, EMBED_TITLE, previewFor, renderNotice } = require("../../sharePreview");

const PUBLIC_BASE = (process.env.SHARE_PUBLIC_BASE || "https://s.rluwa.com").replace(/\/$/, "");
const PLAYGROUND = (process.env.SHARE_PLAYGROUND_URL || "https://rluwa.com/playground/").replace(/\/?$/, "/");
// Not a bare "discord": Discord's in-app browser says it too, and clicks must get the redirect.
const CRAWLER = /Discordbot|Twitterbot|Slackbot|Slack-ImgProxy|facebookexternalhit|Facebot|TelegramBot|WhatsApp|LinkedInBot|redditbot|Embedly|SkypeUriPreview|vkShare|Applebot|Googlebot|bingbot|DuckDuckBot|Mastodon|Pinterestbot|Iframely|Bluesky|Cardyb|Zulip|Mattermost|Synapse|Valve\/Steam/i;

const NOTICES = {
  expired: { title: "This short link has expired", detail: "expires after 7 days" },
  unknown: { title: "This short link was not found", detail: "Check the link, or ask for a new one" },
};
const noticeImages = new Map();

function noticeFor(kind) {
  if (!noticeImages.has(kind)) noticeImages.set(kind, renderNotice(NOTICES[kind]));
  return noticeImages.get(kind);
}

function escapeHtml(text) {
  return text.replace(/[<>&"']/g, ch => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;", "'": "&#39;" })[ch]);
}

// Discord colors the embed's side bar with theme-color; dead links get red to match their image.
function embedPage(id, live) {
  const target = `${PLAYGROUND}?s=${id}`;
  const image = `${PUBLIC_BASE}/${id}.png`;
  const tags = [
    `<meta property="og:type" content="website">`,
    `<meta property="og:site_name" content="Luwa">`,
    `<meta property="og:title" content="${escapeHtml(EMBED_TITLE)}">`,
    `<meta property="og:description" content="${escapeHtml(EMBED_DESCRIPTION)}">`,
    `<meta property="og:url" content="${PUBLIC_BASE}/${id}">`,
    `<meta property="og:image" content="${image}">`,
    `<meta name="twitter:card" content="summary_large_image">`,
    `<meta name="twitter:image" content="${image}">`,
    `<meta name="theme-color" content="${live ? "#0277bd" : "#ff6b6b"}">`,
  ];
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<title>${escapeHtml(EMBED_TITLE)}</title>
${tags.join("\n")}
<meta http-equiv="refresh" content="0;url=${target}">
<style>html{background:#1e1f24;color:#d7dae0;font:14px sans-serif}a{color:#4ea1ff}</style>
<script>location.replace(${JSON.stringify(target)})</script>
</head><body><a href="${target}">Open in the Luwa playground</a></body></html>`;
}

function registerSharePreviewRoutes(app) {
  if (!ENABLE_WEB) return;

  const onShareHost = req => /^s\./i.test(req.hostname || "");

  // /s/<id>[.png] on any host, or /<id>[.png] on the share host.
  app.get(/^\/(?:s\/)?([0-9a-f]{20})(\.png)?\/?$/, async (req, res, next) => {
    const [id, png] = [req.params[0], req.params[1]];
    if (!onShareHost(req) && !req.path.startsWith("/s/")) return next();
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("X-Content-Type-Options", "nosniff");
    const found = getShare(id);
    const live = Boolean(found && !found.expired);

    if (png) {
      record("share", live ? "image fetched" : "dead link image");
      let image = null;
      try {
        image = await (found && !found.expired ? previewFor(id, found.state) : noticeFor(found ? "expired" : "unknown"));
      } catch (err) {
        logBot("Share Preview", `could not render ${id.slice(-6)}: ${err.message}`);
      }
      if (!image) return res.status(404).end();
      res.setHeader("Cache-Control", found && !found.expired ? "public, max-age=86400" : "public, max-age=600");
      return res.type("png").send(image);
    }

    // The playground explains expired or unknown links itself.
    if (!CRAWLER.test(req.get("user-agent") || "")) {
      record("share", live ? "opened" : "dead link opened");
      let source = "";
      try { source = new URL(req.get("referer") || "").hostname; } catch {}
      countView("/s/", source);
      return res.redirect(302, `${PLAYGROUND}?s=${id}`);
    }
    record("share", "embed fetched");
    res.setHeader("Cache-Control", "public, max-age=3600");
    res.type("html").send(embedPage(id, Boolean(found && !found.expired)));
  });

  app.get("/", (req, res, next) => {
    if (!onShareHost(req)) return next();
    res.redirect(302, PLAYGROUND);
  });

  // Anything else on the share host or under /s/ is a mistyped id: answer like an unknown one.
  app.get(/.*/, async (req, res, next) => {
    if (!onShareHost(req) && !req.path.startsWith("/s/")) return next();
    const raw = req.path.replace(/^\/(?:s\/)?/, "").replace(/\/$/, "");
    if (/\.(ico|txt|xml|json|js|css|map|webmanifest)$/i.test(raw)) return res.status(404).end();
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("X-Content-Type-Options", "nosniff");
    if (/\.png$/i.test(raw)) {
      const image = await noticeFor("unknown").catch(() => null);
      if (!image) return res.status(404).end();
      res.setHeader("Cache-Control", "public, max-age=600");
      return res.type("png").send(image);
    }
    if (!CRAWLER.test(req.get("user-agent") || "")) {
      record("share", "invalid link opened");
      return res.redirect(302, `${PLAYGROUND}?s=${encodeURIComponent(raw.slice(0, 64))}`);
    }
    record("share", "embed fetched");
    res.setHeader("Cache-Control", "public, max-age=3600");
    res.type("html").send(embedPage("invalid", false));
  });
}

module.exports = { registerSharePreviewRoutes };
