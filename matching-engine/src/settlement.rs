use std::{collections::BTreeMap, time::Instant};

use serde_json::json;
use shared_types::exchange::{Command, Event, EventData, Side};
use tokio::sync::mpsc;

use crate::{
    dispatcher::{Cached, Work, read_only},
    publisher::{Broadcast, Commit, JournalRecord, ReplyRecord},
    recovery,
};

pub async fn run(
    mut incoming: mpsc::Receiver<Work>,
    outgoing: mpsc::Sender<Commit>,
) -> redis::RedisResult<()> {
    let mut workers = crate::matcher::MarketWorkers::default();
    while let Some(work) = incoming.recv().await {
        let started = Instant::now();
        let mut state = work.state;
        let mut cached = work.cached;
        let mut cursor = work.cursor.clone();
        let mut journal_head = work.journal_head.clone();
        let mut journal = Vec::new();
        let mut events = Vec::new();
        let mut replies = Vec::new();
        let mut marks = BTreeMap::new();
        let mut changed_books = BTreeMap::new();
        let mut broadcasts = Vec::new();
        let command_count = work.commands.len();
        for dispatched in work.commands {
            cursor = dispatched.id;
            let timestamp = recovery::stream_time(&cursor)?;
            let request = match dispatched.request {
                Ok(request) => request,
                Err(error) => {
                    eprintln!("engine skipped malformed command stream_id={cursor} error={error}");
                    continue;
                }
            };
            let request_id = request.request_id.clone();
            let signature = dispatched.dedup_key.as_ref().map(|_| {
                json!({
                    "user_id": request.user_id, "command": request.command,
                })
                .to_string()
            });
            if let Some(prior) = dispatched
                .dedup_key
                .as_ref()
                .and_then(|key| cached.get(key))
            {
                let result = if signature.as_deref() == Some(prior.signature.as_str()) {
                    prior
                        .result
                        .as_deref()
                        .unwrap_or(r#"{"Err":"previous result is unavailable"}"#)
                } else {
                    r#"{"Err":"idempotency key already used for a different command"}"#
                };
                replies.push(ReplyRecord {
                    id: request_id,
                    result: result.to_string(),
                    cache: None,
                });
                continue;
            }

            let mark_market = match &request.command {
                Command::MarkPrice { market, .. } if request.user_id == 0 => Some(market.clone()),
                _ => None,
            };
            let demo_market = match &request.command {
                Command::DemoMarketTick { market, .. } => Some(market.clone()),
                _ => None,
            };
            let mut emitted = Vec::new();
            let result = if read_only(&request.command) {
                state
                    .apply(request, timestamp, &mut emitted, &mut workers)
                    .await
            } else {
                let mut candidate = state.clone();
                let result = candidate
                    .apply(request.clone(), timestamp, &mut emitted, &mut workers)
                    .await;
                if result.is_ok() {
                    let next_sequence = state
                        .sequence
                        .checked_add(emitted.len() as u64)
                        .ok_or_else(|| recovery::corrupt("event sequence overflow"))?;
                    journal.push(JournalRecord {
                        id: cursor.clone(),
                        previous: journal_head,
                        request: serde_json::to_string(&request).map_err(recovery::corrupt)?,
                        sequence: next_sequence.to_string(),
                    });
                    journal_head = cursor.clone();
                    state = candidate;
                } else {
                    emitted.clear();
                }
                result
            };
            for data in emitted {
                state.sequence += 1;
                match &data {
                    EventData::Order(order) => {
                        changed_books.insert(order.input.market.clone(), timestamp);
                    }
                    EventData::Fill(fill) => broadcasts.push(Broadcast {
                        channel: format!("trades.{}", fill.market),
                        payload: json!({ "Trade": {
                            "symbol": fill.market, "trade_id": state.sequence, "price": fill.price,
                            "quantity": fill.qty, "timestamp": timestamp,
                            "taker_side": if fill.side == Side::Long { "Buy" } else { "Sell" },
                        }})
                        .to_string(),
                    }),
                    _ => {}
                }
                let event = Event {
                    id: format!("{cursor}-{}", state.sequence),
                    sequence: state.sequence,
                    timestamp,
                    data,
                };
                events.push(serde_json::to_string(&event).map_err(recovery::corrupt)?);
            }
            if let (Some(market), Err(error)) = (demo_market, &result) {
                eprintln!("demo market tick rejected market={market} error={error}");
            }
            if let Some(market) = mark_market {
                match result {
                    Ok(_) => {
                        let market_state = &state.markets[&market];
                        marks.insert(market, json!({
                            "mark": market_state.mark, "mark_timestamp": market_state.mark_timestamp,
                        }).to_string());
                    }
                    Err(error) => {
                        eprintln!("engine mark rejected request_id={request_id} error={error}")
                    }
                }
            } else {
                let result = serde_json::to_string(&result).map_err(recovery::corrupt)?;
                let cache = dispatched.dedup_key.zip(signature);
                if let Some((key, signature)) = &cache {
                    cached.insert(
                        key.clone(),
                        Cached {
                            signature: signature.clone(),
                            result: Some(result.clone()),
                        },
                    );
                }
                replies.push(ReplyRecord {
                    id: request_id,
                    result,
                    cache,
                });
            }
        }
        // Depth subscribers receive the final book after the committed batch.
        // Trades still publish individually in settlement order.
        for (market, timestamp) in changed_books {
            if let Some(book) = state.markets.get(&market) {
                broadcasts.push(Broadcast {
                    channel: format!("depth.{market}"),
                    payload: json!({ "Depth": book.depth(&market, timestamp) }).to_string(),
                });
            }
        }
        if outgoing
            .send(Commit {
                expected_cursor: work.cursor,
                expected_head: work.journal_head,
                cursor,
                journal_head,
                state,
                journal,
                events,
                replies,
                marks,
                broadcasts,
                command_count,
                dispatch_us: started.duration_since(work.fetched_at).as_micros() as u64,
                settle_us: started.elapsed().as_micros() as u64,
                finished: work.finished,
            })
            .await
            .is_err()
        {
            break;
        }
    }
    Ok(())
}
