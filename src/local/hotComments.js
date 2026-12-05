const DEFAULT_OPTIMIZATION_LEVEL = 1;

function parseHotComments(source) {
  const result = {
    optimizationLevel: DEFAULT_OPTIMIZATION_LEVEL,
    native: false,
    lune: false,
    nosandbox: false,
  };

  // Luau ends a comment at \r too; LuauBot splits the same way.
  for (const rawLine of source.split(/\r\n|\r|\n/)) {
    const line = rawLine.trim();
    if (line === "") continue;
    if (!line.startsWith("--")) break;

    const optimize = /^--!optimize\s+([0-2])\s*$/.exec(line);
    if (optimize) {
      result.optimizationLevel = Number(optimize[1]);
    } else if (/^--!native\s*$/.test(line)) {
      result.native = true;
    } else if (/^--!lune\s*$/.test(line)) {
      result.lune = true;
    } else if (/^--!nosandbox\s*$/.test(line)) {
      result.nosandbox = true;
    }
  }

  return result;
}

module.exports = { parseHotComments, DEFAULT_OPTIMIZATION_LEVEL };
