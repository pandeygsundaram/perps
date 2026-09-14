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
