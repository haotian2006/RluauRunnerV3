const { safeMessage } = require("../sanitize");
const { splitSources } = require("./modules");
const {
  MAX_DOWNLOAD_BYTES,
  fetchBinaryFile,
  fetchFileContent,
} = require("../fetchFile");

const TEXT_EXTENSIONS = [".txt", ".lua", ".luau", ".json"];
const DOC_EXTENSIONS = [".md", ".markdown", ".txt"];

/** Discord reports the size up front; reject before spending a request on it. */
function isTooLarge(attachment) {
  return (
    typeof attachment.size === "number" && attachment.size > MAX_DOWNLOAD_BYTES
  );
}

function tooLargeMessage(attachment) {
  return `\`${attachment.name}\` is ${Math.floor(
    attachment.size / 1024,
  )} KB, over the ${Math.floor(MAX_DOWNLOAD_BYTES / 1024)} KB limit`;
}

/**
 * Read an attachment as text, or null when its name says it is not a text
 * file we know how to read. Throws when the file is over the size cap.
 */
async function checkAndGetAttachmentText(attachment) {
  const isTextFile = TEXT_EXTENSIONS.some((ext) =>
    attachment.name.toLowerCase().endsWith(ext),
  );

  if (!isTextFile) {
    return null;
  }
  if (isTooLarge(attachment)) {
    throw new Error(tooLargeMessage(attachment));
  }
  return await fetchFileContent(attachment.url);
}

async function getInputsFromContext(interaction) {
  const content = interaction.targetMessage.content;
  const attachments = interaction.targetMessage.attachments;

  if (attachments.size === 0) {
    return { inputs: [content], failures: [] };
  }

  const inputs = [];
  const failures = [];
  for (const attachment of attachments.values()) {
    if (isTooLarge(attachment)) {
      failures.push(tooLargeMessage(attachment));
      continue;
    }
    try {
      inputs.push(await fetchBinaryFile(attachment.url));
    } catch (err) {
      failures.push(`\`${attachment.name}\`: ${safeMessage(err)}`);
    }
  }
  return { inputs, failures };
}

/**
 * Extract the code to run from a targeted message
 *
 * @param {import('discord.js').MessageContextMenuCommandInteraction} interaction
 * @returns {Promise<string>}
 */
async function getCodeFromContextMenu(interaction) {
  const { code, modules } = await getRunSourcesFromContextMenu(interaction);
  return code || modules[0]?.code || "";
}

const IGNORED_SECTION = /--\[==\[IGNORE START\]==\][\s\S]*?--\[==\[IGNORE END\]==\]/g;
const MODULE_FILE = /\.luau?$/i;

/**
 * Attachments after the first are modules named after the file.
 *
 * @param {import('discord.js').MessageContextMenuCommandInteraction} interaction
 * @returns {Promise<{ code: string, modules: { name: string, code: string }[] }>}
 */
async function getRunSourcesFromContextMenu(interaction) {
  const content = interaction.targetMessage.content;
  const attachments = interaction.targetMessage.attachments;
  const list = typeof attachments.values === "function"
    ? [...attachments.values()]
    : [attachments.first()].filter(Boolean);

  const regex = /```\w*\s*([\s\S]*?)\s*```/g;
  const sources = [...content.matchAll(regex)].map((m) => ({ code: m[1].trim() }));
  let readFirst = false;
  const extra = [];
  for (const attachment of list) {
    if (!attachment?.url) continue;
    if (readFirst) {
      if (!MODULE_FILE.test(attachment.name)) continue;
      const data = await checkAndGetAttachmentText(attachment);
      if (data) extra.push({ code: data, fileName: attachment.name });
      continue;
    }
    readFirst = true;
    const data = await checkAndGetAttachmentText(attachment);
    if (data) sources.unshift({ code: data });
  }
  sources.push(...extra);

  if (sources.length === 0) return { code: content, modules: [] };
  const { main, modules } = splitSources(sources);
  let code = main[0] ?? "";
  for (let i = 1; i < main.length; i++) {
    const additionalCode = main[i];
    if (additionalCode.includes("{CODE}")) {
      code = additionalCode.replace(/{CODE}/g, code);
    } else {
      code = code + "\n" + additionalCode;
    }
  }
  return {
    code: code.replace(IGNORED_SECTION, ""),
    modules: modules.map((mod) => ({ name: mod.name, code: mod.code.replace(IGNORED_SECTION, "") })),
  };
}

/**
 * Read tag markdown off a targeted message. Unlike getCodeFromContextMenu this
 * keeps the prose: an attached doc wins over the message body, which caps at
 * 2000 characters.
 *
 * @param {import('discord.js').MessageContextMenuCommandInteraction} interaction
 * @returns {Promise<string>}
 */
async function getTagSourceFromContextMenu(interaction) {
  const message = interaction.targetMessage;
  for (const attachment of message.attachments.values()) {
    const name = attachment.name.toLowerCase();
    if (!DOC_EXTENSIONS.some((ext) => name.endsWith(ext))) continue;
    if (isTooLarge(attachment)) {
      throw new Error(tooLargeMessage(attachment));
    }
    return await fetchFileContent(attachment.url);
  }
  return message.content;
}

module.exports = {
  getInputsFromContext,
  getCodeFromContextMenu,
  getRunSourcesFromContextMenu,
  getTagSourceFromContextMenu,
};
