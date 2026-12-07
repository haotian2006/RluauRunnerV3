const { getResources, resourceDisplayName } = require("../resources");
const { listSnippets } = require("../../snippetStore");

const MAX_CHOICES = 25;

async function handleSnippetAutocomplete(interaction) {
  const focused = interaction.options.getFocused().toLowerCase();
  const choices = listSnippets(interaction.user.id)
    .filter((s) => s.name.includes(focused))
    .slice(0, MAX_CHOICES)
    .map((s) => ({ name: s.name, value: s.name }));
  await interaction.respond(choices);
}

async function handleAutocomplete(interaction) {
  if (interaction.commandName === "snippet") {
    return handleSnippetAutocomplete(interaction).catch(() => interaction.respond([]).catch(() => {}));
  }
  if (interaction.commandName !== "tag") return;

  const focused = interaction.options.getFocused().toLowerCase();
  try {
    const files = await getResources();
    const choices = files
      .filter((f) =>
        resourceDisplayName(f.name).toLowerCase().includes(focused),
      )
      .slice(0, MAX_CHOICES)
      .map((f) => ({
        name: resourceDisplayName(f.name),
        value: f.name,
      }));
    await interaction.respond(choices);
  } catch (e) {
    await interaction.respond([]);
  }
}

module.exports = { handleAutocomplete };
