-- Gives a loadstring chunk its own globals table so a run's globals (print, user, ...) aren't
-- shared by every chunk. getfenv/setfenv turn off import/fastcall optimizations in their script
-- and any env getfenv returns, so this is a separate module indexing its own env, not LuauBot's.
-- With shareWith, the chunk uses shareWith's environment instead.
return function(chunk, globals, shareWith)
	if shareWith then
		setfenv(chunk, getfenv(shareWith))
		return chunk
	end
	setfenv(chunk, setmetatable(globals or {}, { __index = getfenv(1) }))
	return chunk
end
