use std::{collections::HashMap, time::Instant};

use redis::{
    AsyncCommands,
    streams::{StreamReadOptions, StreamReadReply},
};
use shared_types::exchange::{COMMANDS, Command, Request};
use tokio::sync::{mpsc, oneshot};

use crate::{engine::State, recovery};

pub struct Work {
    pub cursor: String,
    pub journal_head: String,
    pub state: State,
    pub commands: Vec<Dispatched>,
    pub cached: HashMap<String, Cached>,
    pub fetched_at: Instant,
    pub finished: oneshot::Sender<Option<Committed>>,
}

pub struct Committed {
    pub cursor: String,
    pub journal_head: String,
    pub state: State,
}

pub struct Dispatched {
    pub id: String,
    pub request: Result<Request, String>,
    pub dedup_key: Option<String>,
}

pub struct Cached {
    pub signature: String,
    pub result: Option<String>,
}

pub fn read_only(command: &Command) -> bool {
    matches!(
        command,
        Command::GetBalance
            | Command::GetPositions
            | Command::GetTriggers { .. }
            | Command::GetOrderbook { .. }
            | Command::GetMarkets
    )
}

pub async fn run(
    client: &redis::Client,
    tx: mpsc::Sender<Work>,
    snapshot_interval_ms: i64,
) -> redis::RedisResult<()> {
    let demo_enabled = std::env::var("ENABLE_SIMULATED_TRANSFERS").as_deref() == Ok("true");
    let mut connection = client.get_multiplexed_async_connection().await?;
    loop {
        let Some(recovery::Recovered {
            mut cursor,
            mut journal_head,
            mut state,
            mut snapshot_ms,
        }) = recovery::load(&mut connection).await?
        else {
            continue;
        };
        let options = StreamReadOptions::default()
            .count(32)
            .block(snapshot_interval_ms.min(1000) as usize);
        loop {
            let now = recovery::now_ms();
            if now.saturating_sub(snapshot_ms) >= snapshot_interval_ms {
                if !recovery::save(&mut connection, &cursor, &journal_head, now, &state).await? {
                    break;
                }
                snapshot_ms = now;
            }
            let response: StreamReadReply = connection
                .xread_options(&[COMMANDS], &[&cursor], &options)
                .await?;
            let fetched_at = Instant::now();
            let commands = response
                .keys
                .into_iter()
                .flat_map(|key| key.ids)
                .map(|entry| {
                    let request = decode(&entry).and_then(|request| {
                        if matches!(request.command, Command::DemoMarketTick { .. })
                            && !demo_enabled
                        {
                            return Err("demo market maker is disabled".into());
                        }
                        Ok(request)
                    });
                    let dedup_key = request.as_ref().ok().and_then(|request| {
                        (!read_only(&request.command)
                            && !matches!(
                                request.command,
                                Command::MarkPrice { .. } | Command::DemoMarketTick { .. }
                            ))
                        .then(|| {
                            request
                                .idempotency_key
                                .as_ref()
                                .unwrap_or(&request.request_id)
                                .clone()
                        })
                    });
                    Dispatched {
                        id: entry.id,
                        request,
                        dedup_key,
                    }
                })
                .collect::<Vec<_>>();
            if commands.is_empty() {
                continue;
            }
            let mut keys = commands
                .iter()
                .filter_map(|item| item.dedup_key.as_deref())
                .collect::<Vec<_>>();
            keys.sort_unstable();
            keys.dedup();
            let mut cached = HashMap::new();
            if !keys.is_empty() {
                let fields = keys
                    .iter()
                    .flat_map(|key| [format!("command:{key}"), format!("result:{key}")])
                    .collect::<Vec<_>>();
                let values: Vec<Option<String>> = redis::cmd("HMGET")
                    .arg(recovery::RESULTS)
                    .arg(fields)
                    .query_async(&mut connection)
                    .await?;
                let mut values = values.into_iter();
                for key in keys {
                    let signature = values.next().flatten();
                    let result = values.next().flatten();
                    if let Some(signature) = signature {
                        cached.insert(key.to_string(), Cached { signature, result });
                    }
                }
            }
            let (finished, wait) = oneshot::channel();
            if tx
                .send(Work {
                    cursor,
                    journal_head,
                    state,
                    commands,
                    cached,
                    fetched_at,
                    finished,
                })
                .await
                .is_err()
            {
                return Ok(());
            }
            match wait.await {
                Ok(Some(committed)) => {
                    cursor = committed.cursor;
                    journal_head = committed.journal_head;
                    state = committed.state;
                }
                Ok(None) => break,
                Err(_) => return Ok(()),
            }
        }
    }
}

fn decode(entry: &redis::streams::StreamId) -> Result<Request, String> {
    let payload = entry
        .get::<String>("payload")
        .ok_or("missing command payload")?;
    let request: Request = if let Some(kind) = entry.get::<String>("type") {
        let mut value: serde_json::Value =
            serde_json::from_str(&payload).map_err(|error| error.to_string())?;
        value
            .as_object_mut()
            .ok_or("command must be an object")?
            .insert("command".into(), kind.into());
        serde_json::from_value(value).map_err(|error| error.to_string())?
    } else {
        serde_json::from_str(&payload).map_err(|error| error.to_string())?
    };
    if request.request_id.is_empty()
        || request.request_id.len() > 128
        || request
            .idempotency_key
            .as_ref()
            .is_some_and(|key| key.is_empty() || key.len() > 128)
    {
        return Err("invalid request identifier".into());
    }
    Ok(request)
}
