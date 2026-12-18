#[path = "markets/book.rs"]
mod book;
mod dispatcher;
mod engine;
#[path = "markets/matcher.rs"]
mod matcher;
mod prices;
mod publisher;
mod recovery;
mod settlement;

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let url = std::env::var("REDIS_URL").unwrap_or_else(|_| "redis://127.0.0.1/".into());
    let client = redis::Client::open(url)?;
    let snapshot_interval_ms = std::env::var("ENGINE_SNAPSHOT_INTERVAL_MS")
        .map_or(Ok(300_000i64), |value| value.parse())?;
    if snapshot_interval_ms < 100 {
        return Err("ENGINE_SNAPSHOT_INTERVAL_MS must be at least 100".into());
    }
    eprintln!("engine started snapshot_interval_ms={snapshot_interval_ms}");
    loop {
        let (commands, incoming) = tokio::sync::mpsc::channel(32);
        let (commits, outgoing) = tokio::sync::mpsc::channel(32);
        let stopped = tokio::select! {
            result = prices::run(&client) => result,
            result = dispatcher::run(&client, commands, snapshot_interval_ms) => result,
            result = publisher::run(&client, outgoing) => result,
            result = settlement::run(incoming, commits) => result,
        };
        match stopped {
            Ok(()) => eprintln!("engine task stopped, reconnecting"),
            Err(error) => eprintln!("engine Redis error={error}, reconnecting"),
        }
        tokio::time::sleep(std::time::Duration::from_secs(1)).await;
    }
}
