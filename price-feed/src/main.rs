mod types;

use futures_util::{SinkExt, StreamExt};
use redis::{RedisError, ToRedisArgs, aio::MultiplexedConnection};
use serde_json::json;
use std::{collections::HashMap, time::Duration};
use tokio::time::Instant;
use tokio_tungstenite::{connect_async, tungstenite::Message};

#[cfg(test)]
use tokio::sync::mpsc::{self, UnboundedReceiver};

use crate::types::WsMessage;
#[cfg(test)]
use crate::types::{ExchangeInfo, PriceEvent};

const WS_URL: &str = "wss://fstream.binance.com/market/stream";

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let url = std::env::var("REDIS_URL").unwrap_or_else(|_| "redis://127.0.0.1/".into());
    let client = redis::Client::open(url)?;
    let configured = std::env::var("MARKETS").unwrap_or_else(|_| "BTCUSDT,SOLUSDC,ETHUSDT".into());
    let streams = configured
        .split(',')
        .map(str::trim)
        .filter(|market| !market.is_empty())
        .map(|market| format!("{}@markPrice@1s", market.to_ascii_lowercase()))
        .collect::<Vec<_>>();
    if streams.is_empty() {
        return Err("MARKETS must contain at least one market".into());
    }

    loop {
        match run_feed(&client, &streams).await {
            Ok(()) => eprintln!("price-feed connection closed"),
            Err(error) => eprintln!("price-feed disconnected error={error}"),
        }
        tokio::time::sleep(Duration::from_secs(1)).await;
    }
}

async fn run_feed(
    client: &redis::Client,
    streams: &[String],
) -> Result<(), Box<dyn std::error::Error>> {
    let mut connection = client.get_multiplexed_async_connection().await?;
    let ws_url = std::env::var("PRICE_FEED_WS_URL").unwrap_or_else(|_| WS_URL.into());
    let (mut ws, _) = connect_async(ws_url).await?;
    let mut last_sent = HashMap::new();
    ws.send(Message::Text(
        json!({"method": "SUBSCRIBE", "params": streams, "id": 1})
            .to_string()
            .into(),
    ))
    .await?;
    eprintln!("price-feed subscribed streams={streams:?}");
    while let Some(message) = tokio::time::timeout(Duration::from_secs(15), ws.next()).await? {
        match message? {
            Message::Text(text) => {
                if let Ok(message) = serde_json::from_str::<WsMessage>(&text) {
                    if message.data.event_type != "markPriceUpdate" {
                        continue;
                    }
                    publish_price(
                        &mut connection,
                        &mut last_sent,
                        &message.data.symbol,
                        message.data.price,
                        message.data.event_time,
                    )
                    .await?;
                } else if serde_json::from_str::<serde_json::Value>(&text)
                    .is_ok_and(|value| value.get("code").is_some())
                {
                    return Err(format!("price subscription rejected: {text}").into());
                }
            }
            Message::Ping(payload) => ws.send(Message::Pong(payload)).await?,
            Message::Close(_) => break,
            _ => {}
        }
    }
    Ok(())
}

async fn publish_price(
    connection: &mut MultiplexedConnection,
    last_sent: &mut HashMap<String, Instant>,
    market: &str,
    price: impl ToRedisArgs,
    timestamp: u64,
) -> Result<(), RedisError> {
    let now = Instant::now();
    if last_sent
        .get(market)
        .is_some_and(|last| now.duration_since(*last) < Duration::from_millis(300))
    {
        return Ok(());
    }
    append_price(connection, market, price, timestamp).await?;
    last_sent.insert(market.to_owned(), now);
    Ok(())
}

async fn append_price(
    connection: &mut MultiplexedConnection,
    market: &str,
    price: impl ToRedisArgs,
    timestamp: u64,
) -> Result<(), RedisError> {
    redis::cmd("XADD")
        .arg("price_events")
        .arg("*")
        .arg("market")
        .arg(market)
        .arg("price")
        .arg(price)
        .arg("timestamp")
        .arg(timestamp)
        .query_async::<String>(connection)
        .await?;
    Ok(())
}

#[cfg(test)]
async fn publish_into_queue(
    mut incoming: UnboundedReceiver<PriceEvent>,
    mut connection: MultiplexedConnection,
) {
    let mut last_sent = HashMap::new();
    while let Some(event) = incoming.recv().await {
        publish_price(
            &mut connection,
            &mut last_sent,
            &event.market,
            event.price,
            event.timestamp,
        )
        .await
        .expect("publish price");
    }
}

#[cfg(test)]
async fn send_to_redis(
    connection: &mut MultiplexedConnection,
    event: &PriceEvent,
) -> Result<(), RedisError> {
    append_price(connection, &event.market, event.price, event.timestamp).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use redis::streams::StreamRangeReply;
    use std::time::Duration;
    use tokio::time::sleep;

    #[test]
    fn test_exchange_info_deserialization() {
        let json_str = r#"{
            "symbols": [
                {
                    "symbol": "BTCUSDT",
                    "baseAsset": "BTC",
                    "quoteAsset": "USDT",
                    "contractType": "PERPETUAL",
                    "status": "TRADING"
                },
                {
                    "symbol": "ETHUSDT_241227",
                    "baseAsset": "ETH",
                    "quoteAsset": "USDT",
                    "contractType": "CURRENT_QUARTER",
                    "status": "TRADING"
                },
                {
                    "symbol": "SOLUSDC",
                    "baseAsset": "SOL",
                    "quoteAsset": "USDC",
                    "contractType": "PERPETUAL",
                    "status": "SETTLING"
                },
                {
                    "symbol": "SOLUSDT",
                    "baseAsset": "SOL",
                    "quoteAsset": "USDT",
                    "contractType": "PERPETUAL",
                    "status": "TRADING"
                }
            ]
        }"#;

        let exchange_info: ExchangeInfo =
            serde_json::from_str(json_str).expect("ExchangeInfo should deserialize successfully");

        assert_eq!(exchange_info.symbols.len(), 4);

        let perpetual_trading: Vec<&crate::types::BinanceSymbol> = exchange_info
            .symbols
            .iter()
            .filter(|s| s.contract_type == "PERPETUAL" && s.status == "TRADING")
            .collect();

        assert_eq!(perpetual_trading.len(), 2);
        assert_eq!(perpetual_trading[0].symbol, "BTCUSDT");
        assert_eq!(perpetual_trading[0].base_asset, "BTC");
        assert_eq!(perpetual_trading[0].quote_asset, "USDT");
        assert_eq!(perpetual_trading[1].symbol, "SOLUSDT");
        assert_eq!(perpetual_trading[1].base_asset, "SOL");
        assert_eq!(perpetual_trading[1].quote_asset, "USDT");
    }

    #[test]
    fn test_ws_message_deserialization_and_price_event() {
        let ws_json = r#"{
            "stream": "btcusdt@aggTrade",
            "data": {
                "e": "aggTrade",
                "E": 1700000000123,
                "s": "BTCUSDT",
                "p": "68500.50"
            }
        }"#;

        let message: WsMessage =
            serde_json::from_str(ws_json).expect("WsMessage should deserialize successfully");

        assert_eq!(message.stream, "btcusdt@aggTrade");
        assert_eq!(message.data.symbol, "BTCUSDT");
        assert_eq!(message.data.event_type, "aggTrade");
        assert_eq!(message.data.event_time, 1700000000123);
        assert_eq!(message.data.price, "68500.50");

        let price_event = PriceEvent {
            market: message.data.symbol,
            price: message
                .data
                .price
                .parse::<f64>()
                .expect("Price parse failed"),
            timestamp: message.data.event_time,
        };

        assert_eq!(price_event.market, "BTCUSDT");
        assert_eq!(price_event.price, 68500.50);
        assert_eq!(price_event.timestamp, 1700000000123);
    }

    #[test]
    fn test_ws_message_ignore_non_price_json() {
        let ack_json = r#"{"result": null, "id": 1}"#;
        let result = serde_json::from_str::<WsMessage>(ack_json);
        assert!(
            result.is_err(),
            "Subscription ACK should not parse as WsMessage"
        );

        let malformed = r#"{"stream": "btcusdt", "data": "invalid"}"#;
        let result2 = serde_json::from_str::<WsMessage>(malformed);
        assert!(result2.is_err(), "Malformed WsMessage should fail to parse");
    }

    #[test]
    fn test_price_event_invalid_price_format() {
        let invalid_price = "not_a_float";
        let parsed = invalid_price.parse::<f64>();
        assert!(
            parsed.is_err(),
            "Non-numeric string should fail parsing as f64"
        );
    }

    #[tokio::test]
    async fn test_send_to_redis_stream() {
        let client = redis::Client::open(
            std::env::var("REDIS_URL").unwrap_or_else(|_| "redis://127.0.0.1/".into()),
        )
        .expect("Failed to create Redis client");
        let mut con = client
            .get_multiplexed_async_connection()
            .await
            .expect("Failed to connect to Redis");

        let market_name = format!(
            "TEST_MARKET_{}",
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        );
        let event = PriceEvent {
            market: market_name.clone(),
            price: 54321.75,
            timestamp: 1712345678900,
        };

        send_to_redis(&mut con, &event)
            .await
            .expect("Failed to send price event to redis");

        let reply: StreamRangeReply = redis::cmd("XREVRANGE")
            .arg("price_events")
            .arg("+")
            .arg("-")
            .arg("COUNT")
            .arg(10)
            .query_async(&mut con)
            .await
            .expect("Failed to query redis stream");

        let found = reply.ids.iter().find(|entry| {
            if let Some(redis::Value::BulkString(market_bytes)) = entry.map.get("market") {
                if let Ok(m) = std::str::from_utf8(market_bytes) {
                    return m == market_name;
                }
            }
            false
        });

        assert!(
            found.is_some(),
            "Sent price event should be found in price_events stream"
        );
        let entry = found.unwrap();

        if let Some(redis::Value::BulkString(price_bytes)) = entry.map.get("price") {
            let price_str = std::str::from_utf8(price_bytes).unwrap();
            let price_val: f64 = price_str.parse().unwrap();
            assert_eq!(price_val, 54321.75);
        } else {
            panic!("Missing or invalid price field in Redis stream");
        }

        if let Some(redis::Value::BulkString(ts_bytes)) = entry.map.get("timestamp") {
            let ts_str = std::str::from_utf8(ts_bytes).unwrap();
            let ts_val: u64 = ts_str.parse().unwrap();
            assert_eq!(ts_val, 1712345678900);
        } else {
            panic!("Missing or invalid timestamp field in Redis stream");
        }
    }

    #[tokio::test]
    async fn test_publish_into_queue_throttling() {
        let client = redis::Client::open(
            std::env::var("REDIS_URL").unwrap_or_else(|_| "redis://127.0.0.1/".into()),
        )
        .expect("Failed to create Redis client");
        let con = client
            .get_multiplexed_async_connection()
            .await
            .expect("Failed to connect to Redis");

        let (tx, rx) = mpsc::unbounded_channel::<PriceEvent>();

        tokio::spawn(async move {
            publish_into_queue(rx, con).await;
        });

        let test_market = format!(
            "THROTTLE_TEST_{}",
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        );

        // 1st event -> should be sent immediately
        tx.send(PriceEvent {
            market: test_market.clone(),
            price: 100.0,
            timestamp: 1000,
        })
        .expect("send failed");

        sleep(Duration::from_millis(50)).await;

        // 2nd event arriving quickly (< 300ms) -> should be throttled and not dispatched yet
        tx.send(PriceEvent {
            market: test_market.clone(),
            price: 101.0,
            timestamp: 1100,
        })
        .expect("send failed");

        // 3rd event arriving quickly (< 300ms) -> should update cache, not dispatched yet
        tx.send(PriceEvent {
            market: test_market.clone(),
            price: 102.0,
            timestamp: 1200,
        })
        .expect("send failed");

        sleep(Duration::from_millis(50)).await;

        // Verify that only 1 event has been sent to Redis so far
        let mut con_verify = client
            .get_multiplexed_async_connection()
            .await
            .expect("Failed to connect to Redis");

        let reply: StreamRangeReply = redis::cmd("XREVRANGE")
            .arg("price_events")
            .arg("+")
            .arg("-")
            .arg("COUNT")
            .arg(20)
            .query_async(&mut con_verify)
            .await
            .expect("Query failed");

        let matching_entries: Vec<&redis::streams::StreamId> = reply
            .ids
            .iter()
            .filter(|e| {
                if let Some(redis::Value::BulkString(market_bytes)) = e.map.get("market") {
                    if let Ok(m) = std::str::from_utf8(market_bytes) {
                        return m == test_market;
                    }
                }
                false
            })
            .collect();

        assert_eq!(
            matching_entries.len(),
            1,
            "Only first event should have been dispatched during throttle window"
        );

        // Wait past the 300ms throttle interval
        sleep(Duration::from_millis(350)).await;

        // Send 4th event -> interval > 300ms elapsed, so this should trigger dispatch
        tx.send(PriceEvent {
            market: test_market.clone(),
            price: 105.0,
            timestamp: 1500,
        })
        .expect("send failed");

        sleep(Duration::from_millis(50)).await;

        let reply2: StreamRangeReply = redis::cmd("XREVRANGE")
            .arg("price_events")
            .arg("+")
            .arg("-")
            .arg("COUNT")
            .arg(20)
            .query_async(&mut con_verify)
            .await
            .expect("Query failed");

        let matching_entries2: Vec<&redis::streams::StreamId> = reply2
            .ids
            .iter()
            .filter(|e| {
                if let Some(redis::Value::BulkString(market_bytes)) = e.map.get("market") {
                    if let Ok(m) = std::str::from_utf8(market_bytes) {
                        return m == test_market;
                    }
                }
                false
            })
            .collect();

        assert_eq!(
            matching_entries2.len(),
            2,
            "Exactly two events should have been written to Redis stream after throttling"
        );
    }

    #[tokio::test]
    async fn test_publish_into_queue_multiple_markets() {
        let client = redis::Client::open(
            std::env::var("REDIS_URL").unwrap_or_else(|_| "redis://127.0.0.1/".into()),
        )
        .expect("Failed to create Redis client");
        let con = client
            .get_multiplexed_async_connection()
            .await
            .expect("Failed to connect to Redis");

        let (tx, rx) = mpsc::unbounded_channel::<PriceEvent>();

        tokio::spawn(async move {
            publish_into_queue(rx, con).await;
        });

        let nonce = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let market_a = format!("MARKET_A_{}", nonce);
        let market_b = format!("MARKET_B_{}", nonce);

        tx.send(PriceEvent {
            market: market_a.clone(),
            price: 200.0,
            timestamp: 2000,
        })
        .expect("send failed");

        tx.send(PriceEvent {
            market: market_b.clone(),
            price: 300.0,
            timestamp: 2000,
        })
        .expect("send failed");

        sleep(Duration::from_millis(50)).await;

        let mut con_verify = client
            .get_multiplexed_async_connection()
            .await
            .expect("Failed to connect to Redis");

        let reply: StreamRangeReply = redis::cmd("XREVRANGE")
            .arg("price_events")
            .arg("+")
            .arg("-")
            .arg("COUNT")
            .arg(20)
            .query_async(&mut con_verify)
            .await
            .expect("Query failed");

        let has_market_a = reply.ids.iter().any(|e| {
            if let Some(redis::Value::BulkString(b)) = e.map.get("market") {
                std::str::from_utf8(b)
                    .map(|s| s == market_a)
                    .unwrap_or(false)
            } else {
                false
            }
        });

        let has_market_b = reply.ids.iter().any(|e| {
            if let Some(redis::Value::BulkString(b)) = e.map.get("market") {
                std::str::from_utf8(b)
                    .map(|s| s == market_b)
                    .unwrap_or(false)
            } else {
                false
            }
        });

        assert!(has_market_a, "Market A event should be published");
        assert!(has_market_b, "Market B event should be published");
    }
}
