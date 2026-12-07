const {
  byteCodeOptionsToString,
  getByteCode,
  getByteCodeOptions,
} = require("../../tools/bytecode");
const { byteCodeModalData } = require("../modals");
const { logBot } = require("../../log");
const { record } = require("../../metrics");
const { reply } = require("../reply");
const { buildModuleRun } = require("../modules");
const { sendCompileRequestToRoblox } = require("../tasks");
const {
  applySnippet,
  getSnippet,
  saveSnippet,
} = require("../../snippetStore");

const EXPIRED = "This form expired. Run the command again.";

function radioValue(interaction, customId, fallback) {
  return interaction.fields.getRadioGroup(customId) ?? fallback;
}

function selected(interaction, customId) {
  if (!interaction.fields.fields.has(customId)) return undefined;
  return (interaction.fields.getStringSelectValues(customId) ?? [])[0];
}

function checked(interaction, customId) {
  return new Set(interaction.fields.getCheckboxGroup(customId) ?? []);
}

async function handleByteCodeModal(interaction, nonce) {
  const info = byteCodeModalData[nonce];
  if (!info) {
    await interaction.reply({ content: EXPIRED, ephemeral: true });
    return;
  }
  delete byteCodeModalData[nonce];

  const [mode, architecture] = (selected(interaction, "output") || "bytecode").split(":");
  const flags = checked(interaction, "flags");
  const options = getByteCodeOptions();
  options.architecture = /^(x64|a64|a64_nf|x64_ms)$/.test(architecture) ? architecture : "x64";
  options.native = mode === "native";
  options.asm = mode === "asm";
  options.ir = mode === "ir";
  options.remarks = flags.has("remarks");
  options.constants = flags.has("constants");
  options.optimizeLevel = Number(radioValue(interaction, "optimize_level", "2"));
  options.debugLevel = Number(radioValue(interaction, "debug_level", "2"));

  const ephemeral = flags.has("hide");
  await interaction.deferReply({ ephemeral });

  // Neutralise directives in the source so the modal's options win.
  const content = info.content
    .replace("--!optimize", "--")
    .replace("--!native", "--aaa");

  const bytecode = await getByteCode(options, content);
  await reply(
    interaction,
    byteCodeOptionsToString(options) + bytecode,
    ephemeral,
    "armasm",
    info.msgLink,
  );
}

function resolveSnippet(userId, name) {
  if (!name) return null;
  const snippet = getSnippet(userId, name);
  if (!snippet) throw new Error(`Snippet \`${name}\` no longer exists.`);
  return snippet.code;
}

async function handleCompileModal(interaction, nonce) {
  const info = byteCodeModalData[nonce];
  if (!info) {
    await interaction.reply({ content: EXPIRED, ephemeral: true });
    return;
  }
  delete byteCodeModalData[nonce];

  const flags = checked(interaction, "flags");
  const runTime = interaction.fields.getTextInputValue("run_time") || "15";
  const ephemeral = flags.has("hide");
  const additionalCode =
    interaction.fields.getTextInputValue("additional_code") || "";
  const snippetValue = selected(interaction, "snippet");
  await interaction.deferReply({ ephemeral });

  const headers = `\nOUTPUT_LOGS=${flags.has("logs")}\nTIMESTAMP=${flags.has("timestamps")}\nTIMEOUT=${runTime}\n`;
  const addExtraCode = (main) => /\{CODE\}/i.test(additionalCode)
    ? additionalCode.replace(/\{CODE\}/gi, () => main)
    : additionalCode ? main + "\n" + additionalCode : main;
  let code;
  try {
    const snippet = resolveSnippet(interaction.user.id, snippetValue);
    const wrap = (main) => addExtraCode(snippet === null ? main : applySnippet(snippet, main));
    code = buildModuleRun(info.content, info.modules || [], wrap);
  } catch (error) {
    await interaction.editReply({ content: error.message });
    return;
  }
  if (snippetValue) record("snippet", "apply");
  code = headers + "\n" + code;

  sendCompileRequestToRoblox(
    code,
    interaction.id,
    interaction.token,
    interaction.channelId,
    interaction.targetId,
    interaction,
    info.data,
  ).catch((error) =>
    logBot("Compile Dispatch Failed", error.message),
  );
}

async function handleSnippetModal(interaction, previousName) {
  const name = interaction.fields.getTextInputValue("name");
  const code = interaction.fields.getTextInputValue("code");
  let result;
  try {
    result = saveSnippet(interaction.user.id, name, code, previousName || null);
  } catch (error) {
    await interaction.reply({ content: error.message, ephemeral: true });
    return;
  }
  const renamed = previousName && previousName !== result.name;
  const verb = renamed ? `Renamed \`${previousName}\` to` : result.replaced ? "Updated" : "Saved";
  record("snippet", renamed ? "rename" : result.replaced ? "update" : "save");
  await interaction.reply({
    content: `${verb} snippet \`${result.name}\`. Use it from **Compile With Options** or \`/snippet\`.`,
    ephemeral: true,
  });
}

async function handleModalSubmit(interaction) {
  const [kind, nonce] = interaction.customId.split(/:(.*)/s);
  if (kind === "bytecode_modal") {
    return handleByteCodeModal(interaction, nonce);
  } else if (kind === "compile_modal") {
    return handleCompileModal(interaction, nonce);
  } else if (kind === "snippet_modal") {
    return handleSnippetModal(interaction, nonce);
  }
}

module.exports = { handleModalSubmit };
