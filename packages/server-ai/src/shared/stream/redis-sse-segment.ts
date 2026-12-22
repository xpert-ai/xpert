// KEYS are the run stream, exclusive replay cursor and active producer respectively.
// The stream_start ID fences writes, but replay must include that ID. A replacement
// closes any undrained segment before exposing its own start to readers.
const retain = `
redis.call('XTRIM', KEYS[1], 'MAXLEN', '~', ARGV[1])
if tonumber(ARGV[3]) > 0 then
    redis.call('EXPIRE', KEYS[1], ARGV[3])
    redis.call('EXPIRE', KEYS[2], ARGV[3])
    redis.call('EXPIRE', KEYS[3], ARGV[3])
end
return id
`

export const OPEN_SEGMENT_SCRIPT = `
local tail = redis.call('XREVRANGE', KEYS[1], '+', '-', 'COUNT', 1)
local cursor = tail[1] and tail[1][1] or '0-0'
if tail[1] and redis.call('EXISTS', KEYS[3]) == 1 then
    cursor = redis.call('XADD', KEYS[1], '*', 'data', '{"type":"complete"}')
end
local id = redis.call('XADD', KEYS[1], '*', 'data', ARGV[2])
redis.call('SET', KEYS[2], cursor)
redis.call('SET', KEYS[3], id)
${retain}`

export const APPEND_EVENT_SCRIPT = `
if ARGV[4] and redis.call('GET', KEYS[3]) ~= ARGV[4] then
    return false
end
local id = redis.call('XADD', KEYS[1], '*', 'data', ARGV[2])
if ARGV[5] == 'complete' then
    redis.call('DEL', KEYS[3])
end
${retain}`
