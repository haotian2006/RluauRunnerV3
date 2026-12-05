-- A native call can't yield and blocks every run on that Studio, so work past these limits stays in Luau.
-- Runs get `exports` as _native, never `native` (its hookMethod/defineProperty affect every script in the Studio).
local MAX_PIXEL_BYTES = 16 * 1024 * 1024 -- RGBA bytes of one PNG, or of all of a GIF's frames
local MAX_FILTER_WORK = 2 ^ 26 -- width * height * kernel weights

local lib = if type(native) == "table" then native else {}
local encodePng, encodeGif = lib.encodePng, lib.encodeGif
local convolveSeparable, convolve2D = lib.convolveSeparable, lib.convolve2D
local rasterize = lib.rasterize
local rasterizeBand = lib.rasterizeBand

local Native = {}

-- MeshPart / EditableMesh triangles (native.readMeshGeometry), where the mod can read them.
Native.readMesh = lib.readMeshGeometry

-- Runs a raster.luau writer's commands at width x height and box-filters them by scale into color;
-- false when Luau has to. Native validates before drawing, so a refusal leaves color untouched.
function Native.raster(writer, width: number, height: number, color: buffer, scale: number?, yield): boolean
	if not rasterize then
		return false
	end
	local s = scale or 1
	local ok, err = pcall(rasterize, width, height, writer.buf, writer.n, writer.textures, color, s)
	if ok then
		return true
	end
	local function overBudget(message)
		return type(message) == "string" and string.find(message, "raster: too much work for one call", 1, true) ~= nil
	end
	if not rasterizeBand or not overBudget(err) then
		return false
	end
	-- A failed batch must not leave a partially rendered image for the Luau fallback.
	local staged = buffer.fromstring(buffer.tostring(color))
	local row, rows = 0, 64
	local heightOut = height / s
	while row < heightOut do
		local last = math.min(row + rows, heightOut)
		local bandOk, bandError = pcall(rasterizeBand, width, height, writer.buf, writer.n, writer.textures, staged, s, row, last)
		if bandOk then
			row = last
			if yield then yield() else task.wait() end
		elseif overBudget(bandError) and rows > 1 then
			rows = math.max(1, rows // 2)
		else
			return false
		end
	end
	buffer.copy(color, 0, staged)
	return true
end

-- PNG bytes for an Image, or nil when the Luau encoder has to do it.
function Native.png(image): string?
	if not encodePng then
		return nil
	end
	local ok, png = pcall(function()
		local width, height = image.Size.X, image.Size.Y
		if width * height * 4 > MAX_PIXEL_BYTES then
			return nil
		end
		return encodePng(width, height, image.imageBuffer)
	end)
	return if ok then png else nil
end

-- GIF bytes for equally sized Images, or nil when the Luau encoder has to do it.
function Native.gif(frames, durations, options): string?
	if not encodeGif then
		return nil
	end
	local ok, gif = pcall(function()
		local width, height = frames[1].Size.X, frames[1].Size.Y
		if #frames * width * height * 4 > MAX_PIXEL_BYTES then
			return nil
		end
		local pixels = table.create(#frames)
		for i, frame in frames do
			if frame.Size.X ~= width or frame.Size.Y ~= height then
				return nil
			end
			pixels[i] = frame.imageBuffer
		end
		return encodeGif(width, height, pixels, durations, options and options.loop or 0)
	end)
	return if ok then gif else nil
end

-- These filter in place and return whether they did; a kernel native rejects (GaussianBlur(0)'s
-- NaN weights, say) is left to Luau.
function Native.separable(pixels: buffer, width: number, height: number, kernel: { number }): boolean
	if not convolveSeparable or width * height * #kernel > MAX_FILTER_WORK then
		return false
	end
	return (pcall(convolveSeparable, width, height, pixels, kernel))
end

function Native.kernel2D(pixels: buffer, width: number, height: number, kernel: { number }, size: number, divisor: number?, bias: number?): boolean
	if not convolve2D or width * height * size * size > MAX_FILTER_WORK then
		return false
	end
	return (pcall(convolve2D, width, height, pixels, kernel, size, divisor or 1, bias or 0))
end

local function area(width, height): number
	return if type(width) == "number" and type(height) == "number" then width * height else 0
end

local function tooLarge(what: string)
	error(`{what} is too large for _native; the Image library does it in Luau instead`, 3)
end

local exports = { clock = lib.clock, fnv1a = lib.fnv1a }
if encodePng then
	exports.encodePng = function(width, height, pixels, compression)
		if area(width, height) * 4 > MAX_PIXEL_BYTES then
			tooLarge("the image")
		end
		return encodePng(width, height, pixels, compression)
	end
end
if encodeGif then
	exports.encodeGif = function(width, height, frames, delays, loops)
		if type(frames) == "table" and #frames * area(width, height) * 4 > MAX_PIXEL_BYTES then
			tooLarge("the animation")
		end
		return encodeGif(width, height, frames, delays, loops)
	end
end
if convolveSeparable then
	exports.convolveSeparable = function(width, height, pixels, kernel)
		if type(kernel) == "table" and area(width, height) * #kernel > MAX_FILTER_WORK then
			tooLarge("the filter")
		end
		return convolveSeparable(width, height, pixels, kernel)
	end
end
if convolve2D then
	exports.convolve2D = function(width, height, pixels, weights, size, divisor, bias)
		if type(size) == "number" and area(width, height) * size * size > MAX_FILTER_WORK then
			tooLarge("the filter")
		end
		return convolve2D(width, height, pixels, weights, size, divisor, bias)
	end
end
Native.exports = if next(exports) then table.freeze(exports) else nil

return Native
