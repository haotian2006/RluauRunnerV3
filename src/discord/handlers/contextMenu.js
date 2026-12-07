const { ButtonBuilder, ButtonStyle } = require("discord.js");

const { MAX_DATA_TO_SEND } = require("../../config");
const { encodeZstd } = require("../../chunks");
const { log, logBot } = require("../../log");
const { deliverLocalInput } = require("../../local/dispatch");
const { Inputs, docPreviewStore, putInput } = require("../../state");
const { generateUUID } = require("../../util");
const { analyzeLuau, formatLuau, generateAST } = require("../../tools/luau");
const {
  byteCodeOptionsToString,
  getAnalysisOptions,
  getByteCode,
  getByteCodeOptions,
} = require("../../tools/bytecode");
const {
  getCodeFromContextMenu,
  getInputsFromContext,
  getRunSourcesFromContextMenu,
  getTagSourceFromContextMenu,
} = require("../attachments");
const { buildModuleRun } = require("../modules");
const {
  createByteModal,
  createCompileModal,
  createSnippetModal,
} = require("../modals");
const { MAX_CODE } = require("../../snippetStore");
const { reply } = require("../reply");
const { sendCompileRequestToRoblox } = require("../tasks");
const {
  TAG_PUBLISH_PREFIX,
  buildTagMessage,
  tagTitleFromSource,
} = require("../tagRender");

const INPUT_TTL_MS = 1000 * 30;
const TAG_PREVIEW_TTL_MS = 1000 * 60 * 10;

async function handleInputContext(interaction) {
  await interaction.deferReply();
  const { inputs, failures } = await getInputsFromContext(interaction);
  for (const input of inputs) {
    try {
      const eSize = encodeZstd(input).length;

      if (eSize > MAX_DATA_TO_SEND) {
        await interaction.editReply({
          content: `Input exceeds maximum size of ${Math.floor(
            MAX_DATA_TO_SEND / 1024,
          )} KB after compression (current size: ${Math.floor(
            eSize / 1024,
          )} KB).`,
        });

        return;
      }

      const uid = generateUUID();
      putInput({
        uid: uid,
        id: interaction.user.id,
        input: input,
      });
      deliverLocalInput(interaction.user.id, input);

      log(
        interaction.user.id,
        interaction.user.username,
        interaction.commandName,
        `Input Length: ${input.length} characters`,
      );
      setTimeout(() => {
        delete Inputs[uid];
      }, INPUT_TTL_MS);
    } catch (err) {
      logBot("Input Error", `Error processing input: ${err.message}`);
    }
  }
  const sent = "Sent " + inputs.length + " Input(s)";
  await interaction.editReply({
    content: failures.length
      ? `${sent}\nSkipped ${failures.length}: ${failures.join("; ")}`
      : sent,
  });
}

/** Ephemeral: the source is unreviewed and authors iterate several times per tag. */
async function handleTagPreview(interaction) {
  await interaction.deferReply({ ephemeral: true });
  const text = await getTagSourceFromContextMenu(interaction);

  log(
    interaction.user.id,
    interaction.user.username,
    interaction.commandName,
    `Preview length: ${text.length} characters`,
  );

  if (!text.trim()) {
    await interaction.editReply({
      content:
        "That message has no tag markdown. Put it in the message text, or attach it as a `.md`/`.txt` file.",
    });
    return;
  }

  const uid = generateUUID();
  const displayName = tagTitleFromSource(text) || "Tag Preview";
  const url = interaction.targetMessage.url;
  docPreviewStore[uid] = { text, displayName, url };
  setTimeout(() => {
    delete docPreviewStore[uid];
  }, TAG_PREVIEW_TTL_MS);

  const { embeds, components } = buildTagMessage(text, {
    displayName,
    url,
    extraButtons: [
      new ButtonBuilder()
        .setCustomId(`${TAG_PUBLISH_PREFIX}${uid}`)
        .setLabel("Post publicly")
        .setStyle(ButtonStyle.Secondary),
    ],
  });

  await interaction.editReply({ embeds, components });
}

async function handleSaveSnippet(interaction) {
  const code = await getCodeFromContextMenu(interaction);
  if (code.length > MAX_CODE) {
    await interaction.reply({
      content: `That code is ${code.length} characters; snippets are capped at ${MAX_CODE}.`,
      ephemeral: true,
    });
    return;
  }
  await createSnippetModal(interaction, { code });
}

/** @param {import('discord.js').MessageContextMenuCommandInteraction} interaction */
async function handleContextMenu(interaction) {
  if (interaction.commandName === "input") {
    return handleInputContext(interaction);
  }

  if (interaction.commandName === "previewTag") {
    return handleTagPreview(interaction);
  }

  if (interaction.commandName === "saveSnippet") {
    return handleSaveSnippet(interaction);
  }

  // Only runs use modules; the other tools see main alone.
  const sources = await getRunSourcesFromContextMenu(interaction);
  const modules = sources.modules;
  const code = sources.code || modules[0]?.code || "";

  log(
    interaction.user.id,
    interaction.user.username,
    interaction.commandName,
    `Code length: ${code.length} characters`,
  );
  console.log(
    `User ${interaction.user.username} (${interaction.user.id}) invoked ${interaction.commandName} with code length: ${code.length} characters`,
  );

  if (interaction.commandName === "bytecode") {
    await interaction.deferReply({ ephemeral: false });
    console.log("Generating bytecode with options...");
    const options = getByteCodeOptions(code);
    const bytecode =
      byteCodeOptionsToString(options) + (await getByteCode(options, code));
    await reply(interaction, bytecode, false, "armasm");
  } else if (interaction.commandName === "analyze") {
    await interaction.deferReply({ ephemeral: false });
    const options = getAnalysisOptions(code);

    const analysis = await analyzeLuau(
      code.replace("--!annotate", ""),
      options,
    );
    await reply(interaction, analysis.output, false, "lua");
  } else if (interaction.commandName === "ast") {
    await interaction.deferReply({ ephemeral: false });
    const ast = await generateAST(code);
    await reply(interaction, ast.output, false, "json");
  } else if (interaction.commandName === "format") {
    await interaction.deferReply({ ephemeral: false });
    const result = await formatLuau(code);
    let formattedCode = result.output || "";
    if (formattedCode.match("error: could not format file")) {
      formattedCode = code;
    }
    await reply(interaction, formattedCode, false, "lua");
  } else if (interaction.commandName === "bytecodeWOption") {
    createByteModal(interaction, code);
  } else if (interaction.commandName === "compileWOption") {
    createCompileModal(interaction, sources.code, modules);
  } else if (interaction.commandName === "compile") {
    await interaction.deferReply({ ephemeral: false });
    let runCode;
    try {
      runCode = buildModuleRun(sources.code, modules);
    } catch (error) {
      await interaction.editReply({ content: error.message });
      return;
    }
    sendCompileRequestToRoblox(
      runCode,
      interaction.id,
      interaction.token,
      interaction.channelId,
      interaction.targetId,
      interaction,
    ).catch((error) =>
      logBot("Compile Dispatch Failed", error.message),
    );
  }
}

module.exports = { handleContextMenu };
