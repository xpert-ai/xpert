// The public cursor, producer fence and event share the existing three Redis keys.
// V2 keeps the segment, last acknowledged ID and private claim in the producer
// value. Auxiliary events (e.g. goals) never advance the reply chain.
export const runStreamKey = (threadId: string, runId: string) => `ai:sse:thread:${threadId}:run:${runId}`
export const producerKey = (threadId: string, runId: string) => `ai:sse:producer:thread:${threadId}:run:${runId}`

const retain = `
local ttl = tonumber(ARGV[3])
if not protected then
    redis.call('XTRIM', KEYS[1], 'MAXLEN', '~', ARGV[1])
elseif ttl > 0 and ARGV[5] ~= 'complete' then
    ttl = math.max(ttl, 604800)
end
if ttl > 0 then
    redis.call('EXPIRE', KEYS[1], ttl)
    redis.call('EXPIRE', KEYS[2], ttl)
    redis.call('EXPIRE', KEYS[3], ttl)
end
return id
`

/** Open a segment against the producer observed before the database ownership check.
 * Readers resume after the public cursor, so it must stay strictly before stream_start. */
export const OPEN_SEGMENT_SCRIPT = `
local previous = redis.call('GET', KEYS[3]) or ''
local protected = ARGV[6]
-- A protected producer retains its proof even when closed or sealed. Reject an
-- unbound open before inserting a boundary or replacing either recovery cursor.
if not protected and string.find(previous, '|', 1, true) then return false end
-- During PostgreSQL admission the same predecessor may drain or complete (+).
-- A revocation (#) must invalidate every observation made before the seal.
local function identity(value)
    return string.gsub(value, '^%+?([%d%-]+)|[%d%-]+|', '%1|')
end
if protected and identity(previous) ~= identity(ARGV[7]) then return false end
local marker = string.sub(previous,1,1)
if marker == '#' then
    local revoked = string.match(previous, '^#[%d%-]+|[%d%-]+|(.+)$')
    if not protected or protected == revoked then return false end
end
local tail = redis.call('XREVRANGE', KEYS[1], '+', '-', 'COUNT', 1)
local cursor = tail[1] and tail[1][1] or '0-0'
if tail[1] and previous ~= '' and marker ~= '#' and marker ~= '+' then
    cursor = redis.call('XADD', KEYS[1], '*', 'data', '{"type":"complete"}')
end
local id = redis.call('XADD', KEYS[1], '*', 'data', ARGV[2])
redis.call('SET', KEYS[2], cursor)
redis.call('SET', KEYS[3], protected and (id .. '|' .. id .. '|' .. protected) or id)
${retain}`

/** Link a reply to its acknowledged predecessor in the same atomic operation as XADD.
 * Keep the producer cursor independent of auxiliary events on the shared stream. */
export const APPEND_EVENT_SCRIPT = `
local producer = redis.call('GET', KEYS[3]) or ''
local start, cursor, proof = string.match(producer, '^([%d%-]+)|([%d%-]+)|(.+)$')
local protected = string.find(producer, '|', 1, true)
local id
if ARGV[6] then
    if start ~= ARGV[4] or proof ~= ARGV[6] then return false end
    -- Never introduce an unnoticed hole after eviction or manual trimming.
    if #redis.call('XRANGE', KEYS[1], cursor, cursor, 'COUNT', 1) == 0 then return false end
    if redis.call('XLEN', KEYS[1]) >= math.max(4096, tonumber(ARGV[1])) and ARGV[5] ~= 'complete' then
        return false
    end
    id = redis.call('XADD', KEYS[1], '*', 'data', ARGV[2], 'segment', start, 'prev', cursor)
    local closed = ARGV[5] == 'complete' and '+' or ''
    redis.call('SET', KEYS[3], closed .. start .. '|' .. id .. '|' .. proof)
else
    if ARGV[4] and producer ~= ARGV[4] then return false end
    id = redis.call('XADD', KEYS[1], '*', 'data', ARGV[2])
    if ARGV[5] == 'complete' then redis.call('DEL', KEYS[3]) end
end
${retain}`

// Only a confirmed, irrevocably revoked claim may be sealed. Another
// reclaimer sees the identical cut. A resumed execution has a different proof.
export const SEAL_REPLY_SCRIPT = `
local value = redis.call('GET', KEYS[1]) or ''
local start, cursor, proof = string.match(value, '^[+#]?([%d%-]+)|([%d%-]+)|(.+)$')
if proof ~= ARGV[1] then return false end
if string.sub(value,1,1) ~= '#' then
    redis.call('SET', KEYS[1], '#' .. start .. '|' .. cursor .. '|' .. proof, 'KEEPTTL')
end
return {start, cursor}
`
