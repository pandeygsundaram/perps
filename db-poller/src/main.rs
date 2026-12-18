use db::{DbPools, repository};
use redis::{
    AsyncCommands,
    streams::{StreamReadOptions, StreamReadReply},
};
use shared_types::exchange::{EVENTS, Event};
use std::time::Duration;

const GROUP: &str = "db_poller_group";

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let pools = DbPools::init().await?;
    db::ensure_schema_synced(&pools).await?;
    let url = std::env::var("REDIS_URL").unwrap_or_else(|_| "redis://127.0.0.1/".into());
    let client = redis::Client::open(url)?;
    eprintln!("db-poller started stream={EVENTS}");
    loop {
        if let Err(error) = consume(&client, &pools).await {
            eprintln!("db-poller stopped reading error={error}, retrying");
            tokio::time::sleep(Duration::from_secs(1)).await;
        }
    }
}

async fn consume(
    client: &redis::Client,
    pools: &DbPools,
) -> Result<(), Box<dyn std::error::Error>> {
    let _projection_lease = repository::projection_lease(&pools.app_db).await?;
    let mut conn = client.get_multiplexed_async_connection().await?;
    let group: redis::RedisResult<()> = conn.xgroup_create_mkstream(EVENTS, GROUP, "0").await;
    if let Err(error) = group {
        if error.code() != Some("BUSYGROUP") {
            return Err(error.into());
        }
    }
    let mut pending = true;
    loop {
        let options = StreamReadOptions::default()
            .group(GROUP, "projection")
            .count(256);
        let (start, options) = if pending {
            ("0", options)
        } else {
            (">", options.block(2000))
        };
        let batch: StreamReadReply = conn.xread_options(&[EVENTS], &[start], &options).await?;
        let mut ids = Vec::new();
        let mut events = Vec::new();
        for entry in batch.keys.into_iter().flat_map(|stream| stream.ids) {
            let payload: String = entry.get("payload").ok_or("missing event payload")?;
            events.push(serde_json::from_str::<Event>(&payload)?);
            ids.push(entry.id);
        }
        let Some(last) = events.last() else {
            pending = false;
            continue;
        };
        repository::project_events(pools, &events).await?;
        let _: usize = conn.xack(EVENTS, GROUP, &ids).await?;
        eprintln!(
            "db-poller projected events={} last_sequence={}",
            events.len(),
            last.sequence
        );
    }
}
