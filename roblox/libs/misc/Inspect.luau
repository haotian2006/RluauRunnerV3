-- Native metadata stays shallow; graph traversal uses the caller's sandbox view.
return function(shallow, kindOf)
	local LIMIT = 10000
	local SLOT_LIMIT = 10000
	local function slots(info)
		local storage = info.table
		if storage and storage.layoutAvailable then
			return storage.arrayCapacity + storage.hashSlots
		end
		return nil
	end
	local function describe(value)
		local info = shallow(value)
		info.type = kindOf(value)
		info.estimateNote = nil
		if info.userdata then
			info.userdata.payloadOffset = nil
			if (info.type == "Vector2" and info.userdata.payloadSize == 8)
				or (info.type == "CFrame" and info.userdata.payloadSize == 48) then
				info.estimatePartial = false
			end
		end
		return info
	end
	local function plural(n, word)
		return n .. " " .. word .. (if n == 1 then "" else "s")
	end
	local function summarize(value, result, instanceCount)
		local kind = type(value)
		if kind == "nil" or kind == "boolean" or kind == "number" or kind == "vector" then
			return `{result.type} fits in its 16 byte slot, so it takes no extra memory.`
		end
		local total = result.estimatedTotalBytes
		if result.type == "Instance" and result.instance then
			local name = result.instance.className
			local subject = if instanceCount > 1 then `{name} and its {plural(instanceCount - 1, "descendant")}` else name
			return `{subject}: at least {total} bytes. Each Instance counts only its Luau handle and base Instance data ({result.shallowBytes} bytes); {name} properties and engine memory are not known.`
		end
		local text = `{result.type}: {result.shallowBytes} bytes`
		if result.allocatedBytes and result.allocatedBytes ~= result.shallowBytes then
			text ..= ` ({result.allocatedBytes} after the allocator rounds it up)`
		end
		if total ~= result.shallowBytes then text ..= `, {total} bytes with everything it holds` end
		if result.truncated then
			text ..= `. Counting stopped early, so the real total is higher`
		elseif result.estimatePartial then
			text ..= `. Some memory it owns can't be measured, so this is a minimum`
		end
		return text .. ". Each place that stores it also uses a 16 byte slot."
	end
	local function inspect(value)
		local result = describe(value)
		local total, work = 0, 0
		local instanceCount = 0
		local partial, truncated = result.estimatePartial, false
		local scannedSlots = 0
		local seen, queue = {}, {}
		local tail = 0
		local function enqueue(v)
			work += 1
			if work > LIMIT then
				truncated = true
				return
			end
			local kind = type(v)
			-- Primitive slots are already included in their owning table's capacity.
			if kind == "nil" or kind == "boolean" or kind == "number" or kind == "vector" then
				return
			end
			if not seen[v] then
				seen[v] = true
				tail += 1
				queue[tail] = v
			end
		end
		enqueue(value)
		if tail == 0 then total = result.shallowBytes end
		local head = 1
		while head <= tail do
			local current = queue[head]
			queue[head] = nil
			head += 1
			local info = if head == 2 then result else describe(current)
			total += info.shallowBytes
			partial = partial or info.estimatePartial
			local kind = kindOf(current)
			if kind == "Instance" then instanceCount += 1 end
			if not truncated and kind == "Instance" then
				-- Sandbox proxies filter these children before they reach the inspector.
				for _, child in current:GetChildren() do
					enqueue(child)
					if truncated then break end
				end
			elseif not truncated and type(current) == "table" then
				local capacity = slots(info)
				-- next() also scans empty slots, so reference counts alone cannot bound it.
				if capacity == nil or capacity > SLOT_LIMIT - scannedSlots then
					truncated = true
				else
					scannedSlots += capacity
					for key, item in next, current do
						enqueue(key)
						enqueue(item)
						if truncated then break end
					end
				end
			end
		end
		result.estimatedTotalBytes = total
		result.truncated = truncated
		result.estimatePartial = partial or truncated
		result.summary = summarize(value, result, instanceCount)
		if type(value) == "table" then
			local entries, n = {}, 0
			local capacity = slots(result)
			if capacity == nil or capacity > SLOT_LIMIT then
				result.entriesTruncated = true
			else
				for key, item in next, value do
					if n == 64 then result.entriesTruncated = true; break end
					local k, v = describe(key), describe(item)
					n += 1
					entries[n] = { key = k, value = v }
				end
			end
			result.entries = entries
		end
		return result
	end
	return inspect
end
