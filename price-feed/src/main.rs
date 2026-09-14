mod types;

use std::{collections::HashMap, time::Duration};

use futures_util::{SinkExt, StreamExt};
use redis::{RedisError, aio::MultiplexedConnection};
use serde_json::json;
use tokio::{
    sync::mpsc::{self, UnboundedReceiver},
    time::Instant,
};
use tokio_tungstenite::{connect_async, tungstenite::Message};

use crate::types::{ExchangeInfo, PriceEvent, WsMessage};

const EXCHANGE_INFO_URL: &str = "https://fapi.binance.com/fapi/v1/exchangeInfo";
const WS_URL: &str = "wss://fstream.binance.com/market/stream";

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let redis_client = redis::Client::open("redis://127.0.0.1/")?;

    let (tx, rx) = mpsc::unbounded_channel::<PriceEvent>();

    let redis_connection = redis_client.get_multiplexed_async_connection().await;

    match redis_connection {
        Ok(con) => {
            tokio::spawn(async move {
                publish_into_queue(rx, con).await;
            });
        }
        Err(e) => {
            eprintln!("{}", e);
            panic!("Redis Not connected");
        }
    }

    // --------------------------------------------------
    // 1. Fetch Binance markets
    // --------------------------------------------------

    let response = reqwest::get(EXCHANGE_INFO_URL)
        .await?
        .error_for_status()?
        .json::<ExchangeInfo>()
        .await?;

    println!("Total Binance futures markets: {}", response.symbols.len());

    println!("\nPerpetual markets:");

    for market in &response.symbols {
        if market.contract_type == "PERPETUAL" && market.status == "TRADING" {
            println!(
                "{} -> {}/{}",
                market.symbol, market.base_asset, market.quote_asset
            );
        }
    }

    // --------------------------------------------------
    // 2. Pick two markets
    // --------------------------------------------------

    let markets = ["btcusdt", "solusdc"];

    println!("\nSubscribing to:");

    for market in markets {
        println!("  {}", market);
    }

    // --------------------------------------------------
    // 3. Connect to Binance WebSocket
    // --------------------------------------------------

    let (mut ws, _) = connect_async(WS_URL).await?;

    println!("\nConnected to Binance.");

    // --------------------------------------------------
    // 4. Subscribe to price streams
    // --------------------------------------------------

    let subscription = json!({
        "method": "SUBSCRIBE",
        "params": [
            "btcusdt@aggTrade",
            "solusdc@aggTrade"
        ],
        "id": 1
    });

    ws.send(Message::Text(subscription.to_string().into()))
        .await?;

    println!("Subscription sent.");

    // --------------------------------------------------
    // 5. Read prices forever
    // --------------------------------------------------

    while let Some(message) = ws.next().await {
        match message? {
            Message::Text(text) => {
                match serde_json::from_str::<WsMessage>(&text) {
                    Ok(message) => {
                        let price_event = PriceEvent {
                            market: message.data.symbol,
                            price: message.data.price.parse()?,
                            timestamp: message.data.event_time,
                        };

                        tx.send(price_event)?;
                    }

                    Err(e) => {
                        // Subscription ACKs don't have the same structure
                        println!("Ignoring non-price message: {}", e);
                    }
                }
            }

            Message::Ping(payload) => {
                ws.send(Message::Pong(payload)).await?;
            }

            Message::Close(frame) => {
                println!("CLOSED: {:?}", frame);
                break;
            }

            other => {
                println!("OTHER: {:?}", other);
            }
        }
    }

    Ok(())
}

async fn publish_into_queue(mut rs: UnboundedReceiver<PriceEvent>, mut con: MultiplexedConnection) {
    // get a redis connection

    // push and just insert the data there

    // every 300ms

    // that's it
    let mut market_cache: HashMap<String, (PriceEvent, Instant)> = HashMap::new();

    while let Some(data) = rs.recv().await {
        let now = Instant::now();

        match market_cache.get_mut(&data.market) {
            Some((cached_event, last_sent)) => {
                *cached_event = data;

                if now.duration_since(*last_sent) >= Duration::from_millis(300) {
                    match send_to_redis(&mut con, cached_event).await {
                        Ok(_) => {
                            *last_sent = now;
                        }
                        Err(e) => {
                            eprintln!("Redis error: {}", e);
                        }
                    }
                }
            }
            None => {
                if let Err(e) = send_to_redis(&mut con, &data).await {
                    eprintln!("Redis error: {}", e);
                }
                market_cache.insert(data.market.clone(), (data, now));
            }
        }

        // so we got the map
        // now we have see the market price event
        //
    }
}

async fn send_to_redis(
    con: &mut MultiplexedConnection,
    event: &PriceEvent,
) -> Result<(), RedisError> {
    redis::cmd("XADD")
        .arg("price_events")
        .arg("*")
        .arg("market")
        .arg(&event.market)
        .arg("price")
        .arg(&event.price)
        .arg("timestamp")
        .arg(&event.timestamp)
        .query_async(con)
        .await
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
        let client =
            redis::Client::open("redis://127.0.0.1/").expect("Failed to create Redis client");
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
        let client =
            redis::Client::open("redis://127.0.0.1/").expect("Failed to create Redis client");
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
        let client =
            redis::Client::open("redis://127.0.0.1/").expect("Failed to create Redis client");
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
