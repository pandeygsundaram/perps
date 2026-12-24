use redis::AsyncCommands;
use shared_types::exchange::{COMMANDS, Command, DEMO_MARKETS, Request};
use std::time::Duration;
use tokio::signal::unix::{SignalKind, signal};

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    if std::env::var("ENABLE_SIMULATED_TRANSFERS").as_deref() != Ok("true") {
        return Err("the demo market maker requires simulated transfers".into());
    }
    let maker: i32 = std::env::var("DEMO_MAKER_USER_ID")?.parse()?;
    let taker: i32 = std::env::var("DEMO_TAKER_USER_ID")?.parse()?;
    if maker <= 0 || taker <= 0 || maker == taker {
        return Err("configure two distinct demo user IDs".into());
    }
    let client = redis::Client::open(
        std::env::var("REDIS_URL").unwrap_or_else(|_| "redis://127.0.0.1/".into()),
    )?;
    let mut terminate = signal(SignalKind::terminate())?;
    let mut interrupt = signal(SignalKind::interrupt())?;
    let mut interval = tokio::time::interval(Duration::from_secs(8));
    interval.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
    eprintln!("demo market maker started markets={DEMO_MARKETS:?}");
    loop {
        let quote = tokio::select! {
            _ = terminate.recv() => false,
            _ = interrupt.recv() => false,
            _ = interval.tick() => true,
        };
        let result = tokio::time::timeout(Duration::from_secs(3), async {
            let mut connection = client.get_multiplexed_async_connection().await?;
            let (seconds, micros): (u64, u64) =
                redis::cmd("TIME").query_async(&mut connection).await?;
            let id = seconds * 1_000_000 + micros;
            // One quoting round per interval, even if two instances are started.
            if quote {
                let acquired: Option<String> = redis::cmd("SET")
                    .arg("demo-mm:round")
                    .arg(id)
                    .arg("NX")
                    .arg("PX")
                    .arg(7_000)
                    .query_async(&mut connection)
                    .await?;
                if acquired.is_none() {
                    return Ok::<_, redis::RedisError>(());
                }
            }
            for market in DEMO_MARKETS {
                let request = Request {
                    request_id: format!("demo-mm:{market}:{id}"),
                    idempotency_key: None,
                    user_id: 0,
                    command: Command::DemoMarketTick {
                        market: market.into(),
                        maker,
                        taker,
                        quote,
                    },
                };
                let payload = serde_json::to_string(&request).expect("serializable demo request");
                let _: String = connection
                    .xadd(COMMANDS, "*", &[("payload", payload)])
                    .await?;
            }
            Ok(())
        })
        .await;
        match result {
            Ok(Ok(())) => {}
            Ok(Err(error)) => eprintln!("demo market maker Redis error={error}"),
            Err(_) => eprintln!("demo market maker Redis request timed out"),
        }
        if !quote {
            return Ok(());
        }
    }
}
