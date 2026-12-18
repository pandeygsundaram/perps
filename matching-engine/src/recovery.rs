use std::time::{SystemTime, UNIX_EPOCH};

use redis::{AsyncCommands, Script, aio::MultiplexedConnection, streams::StreamRangeReply};
use serde::{Deserialize, Serialize};
use shared_types::exchange::Request;

use crate::{engine::State, matcher::MarketWorkers};

pub const CURSOR: &str = "engine:cursor";
pub const SNAPSHOT: &str = "engine:snapshot";
pub const JOURNAL: &str = "engine:journal";
pub const JOURNAL_HEAD: &str = "engine:journal-head";
pub const MARKS: &str = "engine:marks";
pub const RESULTS: &str = "engine:request-results";
pub const ORIGIN: &str = "0-0";
const VERSION: u32 = 1;

pub struct Recovered {
    pub cursor: String,
    pub journal_head: String,
    pub snapshot_ms: i64,
    pub state: State,
}

#[derive(Deserialize)]
struct Snapshot {
    version: u32,
    cursor: String,
    journal_head: String,
    created_ms: i64,
    state: State,
}

#[derive(Serialize)]
struct Checkpoint<'a> {
    version: u32,
    cursor: &'a str,
    journal_head: &'a str,
    created_ms: i64,
    state: &'a State,
}

pub fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as i64
}

pub fn corrupt(error: impl ToString) -> redis::RedisError {
    (
        redis::ErrorKind::TypeError,
        "invalid engine recovery data",
        error.to_string(),
    )
        .into()
}

pub fn stream_time(id: &str) -> redis::RedisResult<i64> {
    id.split_once('-')
        .and_then(|(ms, _)| ms.parse().ok())
        .ok_or_else(|| corrupt("invalid command stream ID"))
}

/// The durable cursor can include reads, rejected commands and duplicate requests.
/// The separate journal cursor tracks successful state transitions only.
pub async fn load(conn: &mut MultiplexedConnection) -> redis::RedisResult<Option<Recovered>> {
    let (cursor, head, snapshot, legacy): (
        Option<String>,
        Option<String>,
        Option<String>,
        Option<String>,
    ) = conn
        .mget(&[CURSOR, JOURNAL_HEAD, SNAPSHOT, "engine:state"])
        .await?;
    let cursor = cursor.unwrap_or_else(|| ORIGIN.into());
    let head = head.unwrap_or_else(|| ORIGIN.into());
    let Some(snapshot_data) = snapshot else {
        if head != ORIGIN {
            return Err(corrupt("journal exists without a snapshot"));
        }
        let state: State = match legacy {
            Some(data) => serde_json::from_str(&data).map_err(corrupt)?,
            None if cursor == ORIGIN => State::default(),
            None => return Err(corrupt("command cursor exists without engine state")),
        };
        let created_ms = now_ms();
        if !save(conn, &cursor, &head, created_ms, &state).await? {
            return Ok(None);
        }
        return Ok(Some(Recovered {
            cursor,
            journal_head: head,
            snapshot_ms: created_ms,
            state,
        }));
    };
    let snapshot: Snapshot = serde_json::from_str(&snapshot_data).map_err(corrupt)?;
    if snapshot.version != VERSION {
        return Err(corrupt("unsupported snapshot version"));
    }
    let mut state = snapshot.state;
    let mut previous = snapshot.journal_head;
    let mut workers = MarketWorkers::default();
    let mut replayed = 0;
    while previous != head {
        let records: StreamRangeReply = conn
            .xrange_count(JOURNAL, format!("({previous}"), &head, 128)
            .await?;
        if records.ids.is_empty() {
            // A concurrent writer may have installed a newer checkpoint and trimmed
            // this range. In that case restart recovery from the newer checkpoint.
            let current: Option<String> = conn.get(SNAPSHOT).await?;
            if current.as_deref() != Some(snapshot_data.as_str()) {
                return Ok(None);
            }
            return Err(corrupt("journal tail is missing"));
        }
        for record in records.ids {
            if record.get::<String>("prev").as_deref() != Some(previous.as_str()) {
                let current: Option<String> = conn.get(SNAPSHOT).await?;
                if current.as_deref() != Some(snapshot_data.as_str()) {
                    return Ok(None);
                }
                return Err(corrupt("journal chain has a gap"));
            }
            let payload: String = record
                .get("payload")
                .ok_or_else(|| corrupt("missing journal payload"))?;
            let sequence: u64 = record
                .get("sequence")
                .ok_or_else(|| corrupt("missing journal sequence"))?;
            let request: Request = serde_json::from_str(&payload).map_err(corrupt)?;
            let mut events = Vec::new();
            state
                .apply(request, stream_time(&record.id)?, &mut events, &mut workers)
                .await
                .map_err(corrupt)?;
            state.sequence = state
                .sequence
                .checked_add(events.len() as u64)
                .ok_or_else(|| corrupt("event sequence overflow"))?;
            if state.sequence != sequence {
                return Err(corrupt(
                    "journal replay produced a different event sequence",
                ));
            }
            previous = record.id;
            replayed += 1;
        }
    }
    eprintln!(
        "engine recovered cursor={cursor} snapshot_cursor={} journal_commands={replayed}",
        snapshot.cursor
    );
    Ok(Some(Recovered {
        cursor,
        journal_head: head,
        snapshot_ms: snapshot.created_ms,
        state,
    }))
}

fn snapshot_json(
    cursor: &str,
    head: &str,
    created_ms: i64,
    state: &State,
) -> redis::RedisResult<String> {
    serde_json::to_string(&Checkpoint {
        version: VERSION,
        cursor,
        journal_head: head,
        created_ms,
        state,
    })
    .map_err(corrupt)
}

pub async fn save(
    conn: &mut MultiplexedConnection,
    cursor: &str,
    head: &str,
    created_ms: i64,
    state: &State,
) -> redis::RedisResult<bool> {
    let marks = state
        .markets
        .iter()
        .filter(|(_, market)| market.mark > 0)
        .map(|(name, market)| {
            (
                name,
                serde_json::json!({
                    "mark": market.mark, "mark_timestamp": market.mark_timestamp,
                })
                .to_string(),
            )
        })
        .collect::<Vec<_>>();
    let script = Script::new(
        r#"
        if (redis.call('GET', KEYS[1]) or '0-0') ~= ARGV[1] then return 0 end
        if (redis.call('GET', KEYS[2]) or '0-0') ~= ARGV[2] then return 0 end
        redis.call('SET', KEYS[3], ARGV[3])
        for i = 4, #ARGV, 2 do redis.call('HSET', KEYS[5], ARGV[i], ARGV[i+1]) end
        if ARGV[2] ~= '0-0' then redis.call('XTRIM', KEYS[4], 'MINID', ARGV[2]) end
        return 1
    "#,
    );
    let mut call = script.prepare_invoke();
    call.key(CURSOR)
        .key(JOURNAL_HEAD)
        .key(SNAPSHOT)
        .key(JOURNAL)
        .key(MARKS)
        .arg(cursor)
        .arg(head)
        .arg(snapshot_json(cursor, head, created_ms, state)?);
    for (market, mark) in marks {
        call.arg(market).arg(mark);
    }
    let saved: bool = call.invoke_async(conn).await?;
    if saved {
        eprintln!(
            "engine snapshot saved cursor={cursor} journal_head={head} sequence={}",
            state.sequence
        );
    }
    Ok(saved)
}
