use std::{
    collections::BTreeMap,
    time::{Duration, Instant},
};

use redis::Script;
use serde::Serialize;
use shared_types::exchange::{EVENTS, REPLIES};
use tokio::sync::{mpsc, oneshot};

use crate::{dispatcher::Committed, engine::State, recovery};

#[derive(Serialize)]
pub struct JournalRecord {
    pub id: String,
    pub previous: String,
    pub request: String,
    pub sequence: String,
}

#[derive(Serialize)]
pub struct ReplyRecord {
    pub id: String,
    pub result: String,
    pub cache: Option<(String, String)>,
}

#[derive(Serialize)]
pub struct Broadcast {
    pub channel: String,
    pub payload: String,
}

pub struct Commit {
    pub expected_cursor: String,
    pub expected_head: String,
    pub cursor: String,
    pub journal_head: String,
    pub state: State,
    pub journal: Vec<JournalRecord>,
    pub events: Vec<String>,
    pub replies: Vec<ReplyRecord>,
    pub marks: BTreeMap<String, String>,
    pub broadcasts: Vec<Broadcast>,
    pub command_count: usize,
    pub dispatch_us: u64,
    pub settle_us: u64,
    pub finished: oneshot::Sender<Option<Committed>>,
}

#[derive(Serialize)]
struct Payload<'a> {
    journal: &'a [JournalRecord],
    events: &'a [String],
    replies: &'a [ReplyRecord],
    marks: &'a BTreeMap<String, String>,
    broadcasts: &'a [Broadcast],
}

// The cursor check rejects the whole speculative batch if another engine committed
// first. Values carrying money or sequences stay strings inside Lua.
const COMMIT: &str = r#"
if (redis.call('GET', KEYS[1]) or '0-0') ~= ARGV[1] then return 0 end
if (redis.call('GET', KEYS[2]) or '0-0') ~= ARGV[2] then return 0 end
local batch = cjson.decode(ARGV[5])
local expected_types = {'string', 'string', 'stream', 'stream', 'hash', 'hash'}
for i = 1, #expected_types do
    local current = redis.call('TYPE', KEYS[i]).ok
    if current ~= 'none' and current ~= expected_types[i] then
        return redis.error_reply('WRONGTYPE engine commit key ' .. KEYS[i])
    end
end
if #batch.journal > 0 and redis.call('EXISTS', KEYS[3]) == 1 then
    local info = redis.call('XINFO', 'STREAM', KEYS[3])
    for i = 1, #info, 2 do
        if info[i] == 'last-generated-id' and info[i+1] ~= ARGV[2] then
            return redis.error_reply('engine journal head does not match stream')
        end
    end
end
for _, record in ipairs(batch.journal) do
    redis.call('XADD', KEYS[3], record.id, 'prev', record.previous, 'payload', record.request, 'sequence', record.sequence)
end
for _, event in ipairs(batch.events) do redis.call('XADD', KEYS[4], '*', 'payload', event) end
for _, reply in ipairs(batch.replies) do
    if reply.cache ~= cjson.null then
        redis.call('HSET', KEYS[5], 'command:' .. reply.cache[1], reply.cache[2], 'result:' .. reply.cache[1], reply.result)
    end
end
for market, mark in pairs(batch.marks) do redis.call('HSET', KEYS[6], market, mark) end
redis.call('SET', KEYS[1], ARGV[3])
if ARGV[2] ~= ARGV[4] then redis.call('SET', KEYS[2], ARGV[4]) end
for _, broadcast in ipairs(batch.broadcasts) do redis.call('PUBLISH', broadcast.channel, broadcast.payload) end
for _, reply in ipairs(batch.replies) do
    redis.call('PUBLISH', KEYS[7], '{"request_id":' .. cjson.encode(reply.id) .. ',"result":' .. reply.result .. '}')
end
return 1
"#;

pub async fn run(
    client: &redis::Client,
    mut commits: mpsc::Receiver<Commit>,
) -> redis::RedisResult<()> {
    let mut connection = client.get_multiplexed_async_connection().await?;
    let script = Script::new(COMMIT);
    let mut window = Instant::now();
    let (mut batches, mut commands, mut dispatch, mut settle, mut persist) =
        (0u64, 0u64, 0u64, 0u64, 0u64);
    while let Some(commit) = commits.recv().await {
        let payload = serde_json::to_string(&Payload {
            journal: &commit.journal,
            events: &commit.events,
            replies: &commit.replies,
            marks: &commit.marks,
            broadcasts: &commit.broadcasts,
        })
        .map_err(recovery::corrupt)?;
        let started = Instant::now();
        let committed: bool = script
            .key(recovery::CURSOR)
            .key(recovery::JOURNAL_HEAD)
            .key(recovery::JOURNAL)
            .key(EVENTS)
            .key(recovery::RESULTS)
            .key(recovery::MARKS)
            .key(REPLIES)
            .arg(&commit.expected_cursor)
            .arg(&commit.expected_head)
            .arg(&commit.cursor)
            .arg(&commit.journal_head)
            .arg(payload)
            .invoke_async(&mut connection)
            .await?;
        if committed {
            batches += 1;
            commands += commit.command_count as u64;
            dispatch += commit.dispatch_us;
            settle += commit.settle_us;
            persist += started.elapsed().as_micros() as u64;
            if window.elapsed() >= Duration::from_secs(5) {
                eprintln!(
                    "engine batches={batches} commands={commands} avg_dispatch_us={} avg_settlement_us={} avg_redis_commit_us={}",
                    dispatch / batches,
                    settle / batches,
                    persist / batches
                );
                (batches, commands, dispatch, settle, persist) = (0, 0, 0, 0, 0);
                window = Instant::now();
            }
        }
        let _ = commit.finished.send(committed.then_some(Committed {
            cursor: commit.cursor,
            journal_head: commit.journal_head,
            state: commit.state,
        }));
    }
    Ok(())
}
