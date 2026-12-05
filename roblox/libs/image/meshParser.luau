--!native
--!optimize 2
-- Mesh bytes are untrusted: every count, index and float is checked, and anything off rejects the mesh.

local MAX_BYTES = 8 * 1024 * 1024
local MAX_VERTICES = 100000
local MAX_FACES = 100000
local MAX_COORD = 1e6

local M = {}

local function fail(msg): never
	error("mesh: " .. msg, 0)
end

local function finite(x: number): number
	if x ~= x or x > MAX_COORD or x < -MAX_COORD then
		fail("bad number")
	end
	return x
end

local function reader(buf: buffer, start: number)
	local len = buffer.len(buf)
	local r = { pos = start }
	local function need(n)
		if n < 0 or r.pos + n > len then
			fail("truncated")
		end
	end
	function r.u8()
		need(1)
		local v = buffer.readu8(buf, r.pos)
		r.pos += 1
		return v
	end
	function r.u16()
		need(2)
		local v = buffer.readu16(buf, r.pos)
		r.pos += 2
		return v
	end
	function r.u32()
		need(4)
		local v = buffer.readu32(buf, r.pos)
		r.pos += 4
		return v
	end
	function r.f32()
		need(4)
		local v = buffer.readf32(buf, r.pos)
		r.pos += 4
		return finite(v)
	end
	function r.skip(n)
		need(n)
		r.pos += n
	end
	function r.left()
		return len - r.pos
	end
	return r
end

local function checkCounts(nv, nf)
	if nv < 1 or nv > MAX_VERTICES then
		fail("vertex count")
	end
	if nf < 1 or nf > MAX_FACES then
		fail("face count")
	end
end

-- position, normal, uv; the rest of each vertex (tangent, color) is skipped.
local function readVertices(r, nv, vertexSize, uvFloats, pause)
	if vertexSize < 24 + uvFloats * 4 or vertexSize > 128 then
		fail("vertex size")
	end
	if r.left() < nv * vertexSize then
		fail("truncated vertices")
	end
	local pos, nrm, uv = table.create(nv), table.create(nv), table.create(nv)
	for i = 1, nv do
		local start = r.pos
		pos[i] = { r.f32(), r.f32(), r.f32() }
		nrm[i] = { r.f32(), r.f32(), r.f32() }
		uv[i] = { r.f32(), r.f32() }
		r.skip(vertexSize - (r.pos - start))
		if i % 4096 == 0 then
			pause()
		end
	end
	return pos, nrm, uv
end

local function readFaces(r, nf, faceSize, nv)
	if faceSize < 12 or faceSize > 64 then
		fail("face size")
	end
	if r.left() < nf * faceSize then
		fail("truncated faces")
	end
	local faces = table.create(nf)
	for i = 1, nf do
		local start = r.pos
		local a, b, c = r.u32(), r.u32(), r.u32()
		if a >= nv or b >= nv or c >= nv then
			fail("face index")
		end
		faces[i] = { a + 1, b + 1, c + 1 }
		r.skip(faceSize - (r.pos - start))
	end
	return faces
end

-- LOD offsets into the face list; LOD 0 is faces [lods[1], lods[2]).
local function readLods(r, count, lodSize, nf)
	if count == 0 then
		return 0, nf
	end
	if lodSize < 4 or lodSize > 16 or count > 64 or r.left() < count * lodSize then
		fail("lods")
	end
	local offsets = {}
	for i = 1, count do
		local start = r.pos
		offsets[i] = r.u32()
		r.skip(lodSize - (r.pos - start))
	end
	local first, last = offsets[1], offsets[2] or nf
	if first > last or last > nf or first == last then
		return 0, nf
	end
	return first, last
end

local function build(pos, nrm, uv, faces, first, last, flipV)
	local nv = #pos
	local tris, normals, uvs = table.create(last - first), table.create(last - first), table.create(last - first)
	for i = first + 1, last do
		local f = faces[i]
		local n = #tris + 1
		tris[n] = f
		local fn, fu = table.create(3), table.create(3)
		for k = 1, 3 do
			local v = f[k]
			local p = nrm[v]
			fn[k] = { p[1], p[2], p[3] }
			local t = uv[v]
			fu[k] = { t[1], if flipV then 1 - t[2] else t[2] }
		end
		normals[n], uvs[n] = fn, fu
	end
	local positions = table.create(nv)
	for i = 1, nv do
		positions[i] = pos[i]
	end
	return {
		vertexCount = nv,
		triangleCount = #tris,
		positions = positions,
		triangles = tris,
		normals = normals,
		uvs = uvs,
	}
end

-- version 1.00 / 1.01: text, three "[x,y,z][nx,ny,nz][u,v,w]" vertices per face; 1.00 is half scale.
local function parseText(text: string, scale: number)
	local lineEnd = string.find(text, "\n", 1, true)
	local second = lineEnd and string.find(text, "\n", lineEnd + 1, true)
	if not second then
		fail("truncated")
	end
	local nf = tonumber(string.match(string.sub(text, lineEnd + 1, second - 1), "^%s*(%d+)%s*$"))
	if not nf then
		fail("face count")
	end
	checkCounts(nf * 3, nf)
	local pos, nrm, uv, faces = table.create(nf * 3), table.create(nf * 3), table.create(nf * 3), table.create(nf)
	local n = 0
	for a, b, c in string.gmatch(string.sub(text, second + 1), "%[([^%]]*)%]%s*%[([^%]]*)%]%s*%[([^%]]*)%]") do
		if n >= nf * 3 then
			break
		end
		local function three(s)
			local x, y, z = string.match(s, "^%s*([^,]+),%s*([^,]+),%s*([^,]+)%s*$")
			x, y, z = tonumber(x), tonumber(y), tonumber(z)
			if not (x and y and z) then
				fail("bad vertex")
			end
			return finite(x), finite(y), finite(z)
		end
		n += 1
		local px, py, pz = three(a)
		pos[n] = { px * scale, py * scale, pz * scale }
		nrm[n] = { three(b) }
		local u, v = three(c)
		uv[n] = { u, v }
	end
	if n ~= nf * 3 then
		fail("truncated vertices")
	end
	for i = 1, nf do
		faces[i] = { i * 3 - 2, i * 3 - 1, i * 3 }
	end
	return pos, nrm, uv, faces, 0, nf
end

local function parseV2(r)
	local headerSize = r.u16()
	local vertexSize, faceSize = r.u8(), r.u8()
	local nv, nf = r.u32(), r.u32()
	if headerSize < 12 then
		fail("header")
	end
	r.skip(headerSize - 12)
	checkCounts(nv, nf)
	return nv, nf, vertexSize, faceSize
end

local function parseV3(r, pause)
	local headerSize = r.u16()
	local vertexSize, faceSize = r.u8(), r.u8()
	local lodSize, lodCount = r.u16(), r.u16()
	local nv, nf = r.u32(), r.u32()
	if headerSize < 16 then
		fail("header")
	end
	r.skip(headerSize - 16)
	checkCounts(nv, nf)
	local pos, nrm, uv = readVertices(r, nv, vertexSize, 2, pause)
	local faces = readFaces(r, nf, faceSize, nv)
	local first, last = readLods(r, lodCount, lodSize, nf)
	return pos, nrm, uv, faces, first, last
end

-- 4.00 / 4.01 / 5.00: skinning data sits between the vertices and the faces.
local function parseV4(r, pause)
	local headerSize = r.u16()
	r.u16() -- lod type
	local nv, nf = r.u32(), r.u32()
	local lodCount, boneCount = r.u16(), r.u16()
	if headerSize < 24 then
		fail("header")
	end
	r.skip(headerSize - 16)
	checkCounts(nv, nf)
	local pos, nrm, uv = readVertices(r, nv, 40, 2, pause)
	if boneCount > 0 then
		r.skip(nv * 8)
	end
	local faces = readFaces(r, nf, 12, nv)
	local first, last = readLods(r, lodCount, 4, nf)
	return pos, nrm, uv, faces, first, last
end

-- 6.00 / 7.00: chunks of { name[8], version u32, size u32, data }. Only an uncompressed COREMESH
-- (version 1) is read; 7.00's Draco-compressed core (version 2) is refused.
local function parseChunks(buf, r, pause)
	local core, lods
	while r.left() >= 16 do
		local name = buffer.readstring(buf, r.pos, 8)
		r.skip(8)
		local version, size = r.u32(), r.u32()
		if size > r.left() then
			fail("truncated chunk")
		end
		local nextPos = r.pos + size
		if name == "COREMESH" then
			if version ~= 1 then
				fail("compressed mesh (COREMESH v" .. version .. ") isn't supported")
			end
			local nv = r.u32()
			checkCounts(nv, 1)
			local pos, nrm, uv = readVertices(r, nv, 40, 2, pause)
			local nf = r.u32()
			checkCounts(nv, nf)
			core = { pos, nrm, uv, readFaces(r, nf, 12, nv), nf }
		elseif name == "LODS\0\0\0\0" and version == 1 then
			r.u16() -- lod type
			r.u8() -- high quality lods
			lods = { r.u32(), r.pos }
		end
		r.pos = nextPos
	end
	if not core then
		fail("no COREMESH chunk")
	end
	local first, last = 0, core[5]
	if lods then
		local save = r.pos
		r.pos = lods[2]
		first, last = readLods(r, lods[1], 4, core[5])
		r.pos = save
	end
	return core[1], core[2], core[3], core[4], first, last
end

function M.parse(bytes: string, pause: (() -> ())?)
	pause = pause or function() end
	if type(bytes) ~= "string" then
		return nil, "mesh: not a string"
	end
	if #bytes > MAX_BYTES then
		return nil, "mesh: file too large"
	end
	local header = string.match(string.sub(bytes, 1, 16), "^version (%d%.%d%d)\r?\n")
	if not header then
		return nil, "mesh: not a mesh file"
	end
	local headerEnd = string.find(bytes, "\n", 1, true) :: number
	local ok, a, b, c, d, e, f = pcall(function()
		if header == "1.00" or header == "1.01" then
			return parseText(bytes, if header == "1.00" then 0.5 else 1)
		end
		local buf = buffer.fromstring(bytes)
		local r = reader(buf, headerEnd)
		if header == "2.00" then
			local nv, nf, vertexSize, faceSize = parseV2(r)
			local pos, nrm, uv = readVertices(r, nv, vertexSize, 2, pause)
			return pos, nrm, uv, readFaces(r, nf, faceSize, nv), 0, nf
		elseif header == "3.00" or header == "3.01" then
			return parseV3(r, pause)
		elseif header == "4.00" or header == "4.01" or header == "5.00" then
			return parseV4(r, pause)
		elseif header == "6.00" or header == "7.00" then
			return parseChunks(buf, r, pause)
		end
		fail("version " .. header .. " isn't supported")
	end)
	if not ok then
		return nil, tostring(a)
	end
	local okBuild, geo = pcall(build, a, b, c, d, e, f, header == "1.00" or header == "1.01")
	if not okBuild then
		return nil, tostring(geo)
	end
	return geo
end

M.MAX_BYTES = MAX_BYTES
return M
