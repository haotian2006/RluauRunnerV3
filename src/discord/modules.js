const MODULE_HEADER = /^--\s*module\s*:\s*(.*?)\s*$/i;
const MODULE_NAME = /^[A-Za-z0-9_-]+$/;
const MODULE_MARKER_LINE = /^--==<<\s*FILE:\s*(.*?)\s*>>==--\s*$/;

// Keep in sync with RluauWebPage/docs/playground.html. Only change: require("main") reaches the entry.
const MODULE_BOOTSTRAP = String.raw`
local __playground_entry_results, __playground_entry_running, __playground_entry_module = nil, true, __ENTRY_AS_MODULE__;
do
local entryScript = script
local entryName = nil
local modules = {}
local modReturns = {}
local modLoading = {}
local exportModules = {}
local placeholderMeta = {
  __index = function(_, k) error("Cannot access the exported field '" .. tostring(k) .. "' because it has a cyclic dependency on its requiring module", 2) end,
  __newindex = function(_, k) error("Cannot set the exported field '" .. tostring(k) .. "' because it has a cyclic dependency on its requiring module", 2) end,
}
local function usesExport(src)
  for _, line in src:split("\n") do
    if line:match("^%s*export%s+local[%s(]") or line:match("^%s*export%s+const%s") or line:match("^%s*export%s+function%s") then return true end
  end
  return false
end
local baseRequire = imports.require
function imports.require(x)
  if type(x) == "string" then
    if string.sub(x, 1, 1) == "@" then return baseRequire(x) end
    if x == entryName or x == "main" then x = entryScript else x = imports.thread.module:FindFirstChild(x) end
  end
  local mod = modules[x]
  if mod then
    if type(mod) == "string" then error(mod, 2) end
    local rtr = modReturns[x]
    if not rtr then
      local loading = modLoading[x]
      if type(loading) == "table" then return loading end
      if loading then error("Circular require: " .. (x == entryScript and entryName or x.Name) .. " (only modules that use 'export' can be required in a cycle)", 2) end
      local placeholder = if exportModules[x] then setmetatable({}, placeholderMeta) else nil
      modLoading[x] = placeholder or true
      local ok, result = pcall(function() return table.pack(mod()) end)
      modLoading[x] = nil
      if not ok then error(result, 2) end
      if placeholder then
        local exported = result[1]
        setmetatable(placeholder, nil)
        if type(exported) == "table" then
          for k, v in next, exported do rawset(placeholder, k, v) end
          setmetatable(placeholder, getmetatable(exported))
        end
        table.freeze(placeholder)
        result = table.pack(placeholder)
      end
      modReturns[x] = result
      rtr = result
    end
    return table.unpack(rtr, 1, rtr.n)
  end
  return baseRequire(x)
end
imports._childmods = modules
local filestr = io.read():gsub("%%(%x%x)", function(hex) return string.char(tonumber(hex, 16)) end)
local MARKER = "^%-%-==<<%s*FILE:%s*(.-)%s*>>==%-%-%s*$"
local function parseFiles(str)
  local files = {}
  local name = nil
  local entryName = nil
  local buf = {}
  local function flush()
    if name then
      local src = table.concat(buf, "\n"):gsub("%s+$", "")
      if files[name] then warn('Duplicate file name "' .. name .. '", overwriting') end
      files[name] = src
    end
  end
  for _, line in str:split("\n") do
    line = line:gsub("\r$", "")
    local n = line:match(MARKER)
    if n then
      flush()
      if n == "" then error("File marker with no name") end
      if not entryName then entryName = n end
      name, buf = n, {}
    elseif name then
      table.insert(buf, line)
    end
  end
  flush()
  return files, entryName
end
local files, parsedEntryName = parseFiles(filestr)
entryName = parsedEntryName
for name, src in files do
  if name == entryName and __playground_entry_module then
    local fx, module = _execute(src, name)
    modules[entryScript] = fx or module
    exportModules[entryScript] = usesExport(src)
  elseif name == entryName then
    modules[entryScript] = function()
      if __playground_entry_running then error("Circular require: " .. name, 2) end
      return table.unpack(__playground_entry_results, 1, __playground_entry_results.n)
    end
  else
    local parentModule = Instance.new("ModuleScript", script)
    parentModule.Name = name
    exportModules[parentModule] = usesExport(src)
    local fx, module = _execute(src, name)
    if not fx then
      modules[parentModule] = module
    else
      modules[parentModule] = fx
      module.Parent = parentModule
    end
  end
end
end
local require = imports.require;
`.trim().replace(/\r?\n\s*/g, " ");

function stripExtension(raw) {
  return raw.replace(/\.(luau|lua)$/i, "");
}

// A first line like "-- Module: helper functions" is an ordinary comment, not a header.
function moduleHeader(code) {
  const match = MODULE_HEADER.exec(code.split("\n", 1)[0].replace(/\r$/, ""));
  const name = match && stripExtension(match[1]);
  return name && MODULE_NAME.test(name) ? name : null;
}

function fileModuleName(fileName) {
  return stripExtension(fileName).replace(/[^A-Za-z0-9_-]/g, "_") || null;
}

function splitSources(sources) {
  const main = [];
  const modules = [];
  for (const { code, fileName } of sources) {
    const name = moduleHeader(code) ?? (fileName ? fileModuleName(fileName) : null);
    if (name === null || name.toLowerCase() === "main") main.push(code);
    else modules.push({ name, code });
  }
  return { main, modules };
}

// class and export must sit at a chunk's top level, so an entry using them runs as its own module.
function entryRunsAsModule(code) {
  return /\bclass\s+[A-Za-z_]/.test(code) || /^\s*export\s+(local|const|function)\b/m.test(code);
}

function buildModuleInput(files) {
  const names = new Set();
  for (const file of files) {
    const key = file.name.toLowerCase();
    if (names.has(key)) throw new Error(`Duplicate module name: ${file.name}`);
    names.add(key);
    if (file.code.split("\n").some((line) => MODULE_MARKER_LINE.test(line.replace(/\r$/, "")))) {
      throw new Error(`Module ${file.name} contains a file marker line`);
    }
  }
  return files.map((file) => `--==<< FILE: ${file.name} >>==--\n${file.code}`).join("\n");
}

// ] and % are escaped so the input can't close the comment; the bootstrap decodes them.
function appendModuleInput(code, input) {
  const escaped = input.replace(/%/g, "%25").replace(/\]/g, "%5D");
  return `${code}\n--[[@${escaped}]]`;
}

// Main's line numbers stay put: the bootstrap shares its first code line.
function injectModuleBootstrap(code) {
  const wrap = !entryRunsAsModule(code);
  const bootstrap = MODULE_BOOTSTRAP.replace("__ENTRY_AS_MODULE__", wrap ? "false" : "true");
  const lines = code.split("\n");
  let first = 0;
  while (first < lines.length && /^\s*--!/.test(lines[first])) first++;
  if (!wrap) return [...lines.slice(0, first), bootstrap + " return require(script)"].join("\n");
  if (first < lines.length) lines[first] = bootstrap + " local function __playground_entry(...) " + lines[first];
  else lines.push(bootstrap + " local function __playground_entry(...)");
  return lines.join("\n") + "\nend; __playground_entry_results = table.pack(__playground_entry(...)); __playground_entry_running = false; return table.unpack(__playground_entry_results, 1, __playground_entry_results.n)";
}

// With no unnamed block, the first module is the entry and keeps its name.
function buildModuleRun(mainCode, modules, wrapMain = (code) => code) {
  let entryName = "main";
  if (!mainCode.trim() && modules.length) {
    [{ name: entryName, code: mainCode }, ...modules] = modules;
  }
  mainCode = wrapMain(mainCode);
  if (!modules.length) return mainCode;
  const files = [{ name: entryName, code: entryRunsAsModule(mainCode) ? mainCode : "" }, ...modules];
  return appendModuleInput(injectModuleBootstrap(mainCode), buildModuleInput(files));
}

module.exports = { buildModuleRun, moduleHeader, splitSources };
