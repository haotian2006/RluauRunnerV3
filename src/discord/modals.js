const {
  CheckboxGroupBuilder,
  CheckboxGroupOptionBuilder,
  LabelBuilder,
  ModalBuilder,
  RadioGroupBuilder,
  RadioGroupOptionBuilder,
  StringSelectMenuBuilder,
  StringSelectMenuOptionBuilder,
  TextInputBuilder,
  TextInputStyle,
} = require("discord.js");
const { generateUUID } = require("../util");
const { getByteCodeOptions } = require("../tools/bytecode");
const { MAX_CODE, listSnippets } = require("../snippetStore");

const byteCodeModalData = {};

const MODAL_TTL_MS = 5 * 60 * 1000;
const ARCHITECTURES = ["x64", "a64", "a64_nf", "x64_ms"];
const NATIVE_MODES = [
  ["native", "Native codegen"],
  ["asm", "Native assembly"],
  ["ir", "Native IR"],
];
const BYTECODE_OUTPUTS = [
  ["bytecode", "Bytecode"],
  ...NATIVE_MODES.flatMap(([mode, label]) =>
    ARCHITECTURES.map((arch) => [`${mode}:${arch}`, `${label} (${arch})`])),
];

function remember(nonce, entry) {
  byteCodeModalData[nonce] = entry;
  setTimeout(() => {
    delete byteCodeModalData[nonce];
  }, MODAL_TTL_MS).unref?.();
}

function messageLink(data) {
  return `https://discord.com/channels/@me/${data.channelId}/${data.targetId}`;
}

function radio(customId, choices, selected) {
  return new RadioGroupBuilder()
    .setCustomId(customId)
    .setRequired(true)
    .setOptions(choices.map(([value, label]) =>
      new RadioGroupOptionBuilder()
        .setValue(value)
        .setLabel(label)
        .setDefault(value === selected),
    ));
}

function checkboxes(customId, choices) {
  return new CheckboxGroupBuilder()
    .setCustomId(customId)
    .setRequired(false)
    .setMinValues(0)
    .setMaxValues(choices.length)
    .setOptions(choices.map(([value, label, isDefault]) =>
      new CheckboxGroupOptionBuilder()
        .setValue(value)
        .setLabel(label)
        .setDefault(Boolean(isDefault)),
    ));
}

const levels = [["0", "0"], ["1", "1"], ["2", "2"]];

async function createByteModal(data, code) {
  const nonce = generateUUID();
  const options = getByteCodeOptions(code);
  const mode = options.asm ? "asm" : options.ir ? "ir" : options.native ? "native" : null;
  const output = mode ? `${mode}:${options.architecture}` : "bytecode";
  const debugLevel = /--!debug\s+\d/.test(code) ? options.debugLevel : 2;

  const modal = new ModalBuilder()
    .setCustomId(`bytecode_modal:${nonce}`)
    .setTitle("Generate Bytecode")
    .addLabelComponents(
      new LabelBuilder()
        .setLabel("Output")
        .setStringSelectMenuComponent(
          new StringSelectMenuBuilder()
            .setCustomId("output")
            .setRequired(true)
            .setOptions(BYTECODE_OUTPUTS.map(([value, label]) =>
              new StringSelectMenuOptionBuilder()
                .setValue(value)
                .setLabel(label)
                .setDefault(value === output),
            )),
        ),
      new LabelBuilder()
        .setLabel("Optimize level")
        .setRadioGroupComponent(radio("optimize_level", levels, String(options.optimizeLevel))),
      new LabelBuilder()
        .setLabel("Debug level")
        .setRadioGroupComponent(radio("debug_level", levels, String(debugLevel))),
      new LabelBuilder()
        .setLabel("Options")
        .setCheckboxGroupComponent(checkboxes("flags", [
          ["remarks", "Remarks", options.remarks],
          ["constants", "Dump constants", options.constants],
          ["hide", "Hide result"],
        ])),
    );

  remember(nonce, { data, content: code, msgLink: messageLink(data) });
  await data.showModal(modal);
}

function snippetOption({ name, code }) {
  const firstLine = code.split("\n").find((line) => line.trim()) || "";
  return new StringSelectMenuOptionBuilder()
    .setValue(name)
    .setLabel(name)
    .setDescription(firstLine.trim().slice(0, 100) || "(empty)");
}

// A select needs at least one option, so users without snippets get no field.
function snippetField(userId) {
  const snippets = listSnippets(userId).slice(0, 25);
  if (!snippets.length) return [];
  return [
    new LabelBuilder()
      .setLabel("Snippet")
      .setDescription("Wraps the message's code at {CODE}, or runs before it")
      .setStringSelectMenuComponent(
        new StringSelectMenuBuilder()
          .setCustomId("snippet")
          .setRequired(false)
          .setMinValues(0)
          .setMaxValues(1)
          .setOptions(snippets.map(snippetOption)),
      ),
  ];
}

async function createCompileModal(data, code, modules = []) {
  const nonce = generateUUID();

  const modal = new ModalBuilder()
    .setCustomId(`compile_modal:${nonce}`)
    .setTitle("Compile With Options")
    .addLabelComponents(
      ...snippetField(data.user.id),
      new LabelBuilder()
        .setLabel("Additional code")
        .setDescription("{CODE} is the message's code, with the snippet already applied")
        .setTextInputComponent(
          new TextInputBuilder()
            .setCustomId("additional_code")
            .setStyle(TextInputStyle.Paragraph)
            .setValue("{CODE}")
            .setRequired(false),
        ),
      new LabelBuilder()
        .setLabel("Options")
        .setCheckboxGroupComponent(checkboxes("flags", [
          ["logs", "Output logs"],
          ["timestamps", "Timestamps"],
          ["hide", "Hide result"],
        ])),
      new LabelBuilder()
        .setLabel("Max run time (seconds)")
        .setTextInputComponent(
          new TextInputBuilder()
            .setCustomId("run_time")
            .setStyle(TextInputStyle.Short)
            .setValue("15")
            .setRequired(true),
        ),
    );

  remember(nonce, { data, content: code, modules, msgLink: messageLink(data) });
  await data.showModal(modal);
}

/** previousName is set when editing, so a changed name renames the snippet. */
async function createSnippetModal(interaction, { name = "", code = "", previousName = null } = {}) {
  const nameInput = new TextInputBuilder()
    .setCustomId("name")
    .setStyle(TextInputStyle.Short)
    .setMinLength(1)
    .setMaxLength(32)
    .setRequired(true);
  if (name) nameInput.setValue(name);

  const codeInput = new TextInputBuilder()
    .setCustomId("code")
    .setStyle(TextInputStyle.Paragraph)
    .setMaxLength(MAX_CODE)
    .setRequired(true);
  if (code) codeInput.setValue(code);

  const modal = new ModalBuilder()
    .setCustomId(previousName ? `snippet_modal:${previousName}` : "snippet_modal")
    .setTitle(previousName ? "Edit Snippet" : "Save Snippet")
    .addLabelComponents(
      new LabelBuilder()
        .setLabel("Name")
        .setDescription("Letters, digits, - and _")
        .setTextInputComponent(nameInput),
      new LabelBuilder()
        .setLabel("Code")
        .setDescription("{CODE} is replaced with the code you run the snippet on")
        .setTextInputComponent(codeInput),
    );
  await interaction.showModal(modal);
}

module.exports = {
  byteCodeModalData,
  createByteModal,
  createCompileModal,
  createSnippetModal,
};
