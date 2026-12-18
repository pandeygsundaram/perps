use redis::AsyncCommands;
use shared_types::exchange::{COMMANDS, Command, OrderInput, OrderType, Request, Side};

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let mut args = std::env::args().skip(1);
    let maker: i32 = args
        .next()
        .ok_or("provide maker and taker user IDs from the demo API")?
        .parse()?;
    let taker: i32 = args
        .next()
        .ok_or("provide maker and taker user IDs from the demo API")?
        .parse()?;
    if maker <= 0 || taker <= 0 || maker == taker || args.next().is_some() {
        return Err("expected two distinct positive demo user IDs".into());
    }
    let url = std::env::var("REDIS_URL").unwrap_or_else(|_| "redis://127.0.0.1/".into());
    let client = redis::Client::open(url)?;
    let mut connection = client.get_multiplexed_async_connection().await?;
    let market = "BTCUSDT".to_string();
    let limit = |side| {
        Command::CreateOrder(OrderInput {
            market: market.clone(),
            side,
            order_type: OrderType::Limit,
            price: 10_000,
            qty: 2,
            leverage: 1,
            max_slippage: 0,
            post_only: side == Side::Short,
            reduce_only: false,
        })
    };
    for (user_id, command) in [
        (maker, Command::AddBalance { amount: 100_000 }),
        (taker, Command::AddBalance { amount: 100_000 }),
        (maker, limit(Side::Short)),
        (taker, limit(Side::Long)),
    ] {
        let request = Request {
            request_id: uuid::Uuid::new_v4().to_string(),
            idempotency_key: None,
            user_id,
            command,
        };
        let payload = serde_json::to_string(&request)?;
        let id: String = connection
            .xadd(COMMANDS, "*", &[("payload", payload)])
            .await?;
        println!(
            "seed command queued stream_id={id} request_id={}",
            request.request_id
        );
    }
    Ok(())
}
