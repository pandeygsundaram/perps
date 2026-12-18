use redis::{
    AsyncCommands, Script,
    streams::{StreamReadOptions, StreamReadReply},
};
use shared_types::exchange::{COMMANDS, Command, Request};

const CURSOR: &str = "engine:price-cursor";
const PRICE_STREAM: &str = "price_events";

fn price_units(price: &str) -> Option<i64> {
    let (whole, fraction) = price.split_once('.').unwrap_or((price, ""));
    if !whole.bytes().all(|byte| byte.is_ascii_digit())
        || !fraction.bytes().all(|byte| byte.is_ascii_digit())
    {
        return None;
    }
    // Quote amounts use cents per contract. Round a fractional cent down.
    let fraction = fraction
        .bytes()
        .chain([b'0', b'0'])
        .take(2)
        .fold(0i64, |value, digit| value * 10 + i64::from(digit - b'0'));
    whole
        .parse::<i64>()
        .ok()?
        .checked_mul(100)?
        .checked_add(fraction)
        .filter(|price| *price > 0)
}

pub async fn run(client: &redis::Client) -> redis::RedisResult<()> {
    let mut connection = client.get_multiplexed_async_connection().await?;
    let forward = Script::new(
        r#"
        if (redis.call('GET', KEYS[1]) or '0-0') ~= ARGV[1] then return 0 end
        if ARGV[3] ~= '' then redis.call('XADD', KEYS[2], '*', 'payload', ARGV[3]) end
        redis.call('SET', KEYS[1], ARGV[2])
        return 1
    "#,
    );
    loop {
        let cursor: Option<String> = connection.get(CURSOR).await?;
        let cursor = cursor.unwrap_or_else(|| "0-0".into());
        let options = StreamReadOptions::default().count(1).block(2000);
        let reply: StreamReadReply = connection
            .xread_options(&[PRICE_STREAM], &[&cursor], &options)
            .await?;
        let Some(entry) = reply.keys.into_iter().flat_map(|stream| stream.ids).next() else {
            continue;
        };
        let payload = match (
            entry.get::<String>("market"),
            entry
                .get::<String>("price")
                .as_deref()
                .and_then(price_units),
            entry.get::<i64>("timestamp"),
        ) {
            (Some(market), Some(price), Some(source_timestamp)) => serde_json::json!(Request {
                request_id: format!("price:{}", entry.id),
                idempotency_key: None,
                user_id: 0,
                command: Command::MarkPrice {
                    market,
                    price,
                    source_timestamp
                },
            })
            .to_string(),
            _ => {
                eprintln!("engine ignored invalid price stream_id={}", entry.id);
                String::new()
            }
        };
        let _: bool = forward
            .key(CURSOR)
            .key(COMMANDS)
            .arg(cursor)
            .arg(entry.id)
            .arg(payload)
            .invoke_async(&mut connection)
            .await?;
    }
}
